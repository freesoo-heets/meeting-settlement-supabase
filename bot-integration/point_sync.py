"""
point_sync.py  —  카톡 봇 점수판 → 모임 관리 사이트(gangseojjinc.vercel.app) 회원 현황

[동작]
  · 봇을 켜고 1분 뒤, 그 뒤로 SYNC_INTERVAL 마다 강서2026 점수판 전체를
    Supabase 의 bot_points 표에 통째로 올린다.
  · 점수판이 지난번과 같으면 올리지 않는다.
  · 점수판에서 빠진 사람(퇴장·장기 미활동)은 bot_points 에서도 지운다.
  · 운영진이 !점수올리기 를 치면 즉시 올린다.

[안전장치]
  · 이 모듈은 bot_points 표만 쓴다. 다른 표는 건드리지 않는다.
  · 점수판이 비어 있으면(데이터 훼손 의심) 아무것도 지우지 않는다.
  · 설정은 meeting_sync 와 같은 파일(~/ipy/meeting_sync_config.json)을 쓴다.
    키는 로그에 찍지 않는다.
"""

import hashlib
import json
import threading
import time
from datetime import datetime, timezone

import requests

import meeting_sync
import point_helper
import ticket_helper
import user_helper

ROOM = point_helper.TARGET_ROOM     # 점수판의 방 이름 키 ("강서2026")
FIRST_DELAY = 20                    # 봇을 켠 뒤 첫 업로드까지 (초)
SYNC_INTERVAL = 10                  # 업로드 간격 (초) — 사이트 대국신청이 점수·티켓을 거의 실시간으로 확인하도록
                                    # (점수·메달·티켓이 바뀐 때만 실제로 올린다)

_lock = threading.Lock()
_last_hash = None


def _iso(ms):
    try:
        return datetime.fromtimestamp(int(ms) / 1000, tz=timezone.utc).isoformat()
    except Exception:
        return None


def build_rows():
    """점수판을 bot_points 행 목록으로 만든다"""
    with point_helper.db_lock:
        room_data = dict(point_helper.load_point_db().get(ROOM, {}))
        season = int(room_data.get("_seasonCount", 1) or 1)
        items = [(k, dict(v)) for k, v in room_data.items()
                 if k != "_seasonCount" and isinstance(v, dict)]

    items.sort(key=lambda kv: kv[1].get("exp", 0), reverse=True)

    rows = []
    for i, (key, u) in enumerate(items):
        short = point_helper.display_name(key, u.get("name", ""))
        if not short or (str(short).isdigit() and len(str(short)) >= 6):
            continue   # 닉네임을 모르는 기록은 사이트에서 맞출 수 없으므로 건너뛴다
        try:
            tickets = int(ticket_helper.get_tickets(key, ROOM) or 0)
        except Exception:
            tickets = 0
        rows.append({
            "kakao_uid": str(key),
            "name": str(short).strip(),
            "full_name": point_helper.display_full(key, u.get("name", "")),
            "exp": int(u.get("exp", 0) or 0),
            "rank": i + 1,
            "trophies": point_helper.shown_trophies(point_helper.compress_trophies(u.get("trophies", "") or "")) + _game_badges(key),
            "tickets": tickets,
            "season": season,
            "last_active": _iso(u.get("last_update", 0)),
        })
    return rows


def _game_badges(uid):
    try:
        import game_champions
        return game_champions.badges(uid)
    except Exception:
        return ""


def _headers(cfg):
    key = cfg["service_key"]
    h = {"apikey": key, "Content-Type": "application/json"}
    if key.startswith("eyJ"):
        h["Authorization"] = f"Bearer {key}"
    return h


_last_roster = None


def sync_roster(cfg):
    """
    카톡방 인원(유령 명단 기준)의 짧은 닉네임을 room_roster 에 올린다.
    사이트는 가입할 때 이 명단에 없는 닉네임이면 '게스트'로 등록한다.
    명단이 바뀌었을 때만 올리고, 명단이 비어 있으면(읽기 실패 의심) 아무것도 지우지 않는다.
    """
    global _last_roster
    try:
        import member_sync
        nicks = user_helper.load_room_members()
    except Exception as e:
        return f"방 명단 읽기 실패: {e}"
    rows = {}
    for nick in nicks:
        short = member_sync.short_of(nick) or user_helper.get_short_name(nick)
        if short:
            rows[short] = nick
    if not rows:
        return ""
    sig = json.dumps(sorted(rows.items()), ensure_ascii=False)
    if sig == _last_roster:
        return ""
    base = f"{cfg['supabase_url']}/rest/v1/room_roster"
    hdr = _headers(cfg)
    now = datetime.now(timezone.utc).isoformat()
    try:
        r = requests.post(base, params={"on_conflict": "name"},
                          json=[{"name": k, "full_nick": v, "synced_at": now} for k, v in rows.items()],
                          headers={**hdr, "Prefer": "resolution=merge-duplicates,return=minimal"}, timeout=20)
        if r.status_code not in (200, 201, 204):
            return f"방 명단 업로드 실패 {r.status_code} {r.text[:120]}"
        requests.delete(base, params={"synced_at": f"lt.{now}"}, headers={**hdr, "Prefer": "return=minimal"}, timeout=20)
    except Exception as e:
        return f"방 명단 연결 실패: {e}"
    _last_roster = sig
    print(f"[점수연동] 방 명단 {len(rows)}명 반영")
    return ""


def run_sync(force=False):
    """반환: (올린 행 수 또는 None(변화 없음), 오류 메시지)"""
    global _last_hash
    cfg = meeting_sync.load_config()
    if not cfg:
        return None, "설정 파일 없음"

    with _lock:
        roster_err = sync_roster(cfg)
        if roster_err:
            print(f"[점수연동] {roster_err}")
        rows = build_rows()
        if not rows:
            return None, "점수판이 비어 있어 올리지 않았습니다."

        # last_active 는 채팅마다 바뀌므로 비교에서 뺀다 (점수·메달·티켓이 바뀔 때만 올림)
        sig = json.dumps([{k: v for k, v in r.items() if k != "last_active"} for r in rows],
                         ensure_ascii=False, sort_keys=True)
        h = hashlib.sha1(sig.encode("utf-8")).hexdigest()
        if not force and h == _last_hash:
            return None, ""

        now = datetime.now(timezone.utc).isoformat()
        for r in rows:
            r["synced_at"] = now

        base = f"{cfg['supabase_url']}/rest/v1/bot_points"
        hdr = _headers(cfg)
        try:
            r = requests.post(base, params={"on_conflict": "kakao_uid"}, json=rows,
                              headers={**hdr, "Prefer": "resolution=merge-duplicates,return=minimal"},
                              timeout=20)
            if r.status_code not in (200, 201, 204):
                return None, f"업로드 실패 {r.status_code} {r.text[:120]}"

            # 이번에 올리지 않은 행 = 점수판에서 빠진 사람
            r = requests.delete(base, params={"synced_at": f"lt.{now}"},
                                headers={**hdr, "Prefer": "return=minimal"}, timeout=20)
            if r.status_code not in (200, 204):
                return len(rows), f"정리 실패 {r.status_code} {r.text[:120]}"
        except Exception as e:
            return None, f"연결 실패: {e}"

        _last_hash = h
        return len(rows), ""


CHAT_EVERY = 6   # 채팅 연동은 점수 연동 6번에 한 번 (= 1분마다). 채팅 기록 파일이 커서 매번 읽지 않는다


def _loop():
    time.sleep(FIRST_DELAY)
    tick = 0
    while True:
        try:
            n, err = run_sync()
            if err:
                print(f"[점수연동] {err}")
            elif n:
                print(f"[점수연동] {n}명 반영")
        except Exception as e:
            print(f"[점수연동 오류] {e}")
        # ★ 회원현황 마지막 채팅 · 채팅 내역도 같은 흐름에서 올린다
        if tick % CHAT_EVERY == 0:
            try:
                import chat_sync
                chat_sync.sync_once(first=(tick == 0))
            except Exception as e:
                print(f"[채팅연동 오류] {e}")
        tick += 1
        time.sleep(SYNC_INTERVAL)


def start_sync():
    if not meeting_sync.load_config():
        print("⚠️ 점수 사이트 연동 꺼짐 (meeting_sync_config.json 없음)")
        return
    threading.Thread(target=_loop, daemon=True).start()
    print(f"✅ 점수 사이트 연동 시작 ({SYNC_INTERVAL // 60}분마다)")


def sync_soon():
    """점수·티켓이 바뀐 직후 홈페이지에 바로 올린다 (백그라운드, 답장 없음)"""
    def _run():
        try:
            n, err = run_sync(force=True)
            if err:
                print(f"[점수연동 즉시] {err}")
            elif n:
                print(f"[점수연동 즉시] {n}명 반영")
        except Exception as e:
            print(f"[점수연동 즉시 오류] {e}")
    if meeting_sync.load_config():
        threading.Thread(target=_run, daemon=True).start()


def handle_command(chat, command, arg):
    if command not in ["!점수올리기", "!점수연동"]:
        return False
    if not meeting_sync._is_admin(chat):
        chat.reply("🚫 운영진만 사용할 수 있습니다.")
        return True
    n, err = run_sync(force=True)
    if err:
        chat.reply(f"⚠️ {err}")
    else:
        chat.reply(f"✅ 사이트 회원 현황에 점수 {n}명 반영했습니다.")
    return True

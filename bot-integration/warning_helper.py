"""Warning commands: dispatch with handle(chat, command, arg, admin_room)."""
import time
import threading
import admin_helper
import feedback_helper as fb

COMMANDS = {"!경고","!경고조회","!경고이력","!경고목록","!경고회수","!경고초기화","!강퇴대상","!내경고"}
HELP = "!경고 닉네임 사유 / !경고조회 닉네임 / !경고이력 닉네임 / !경고목록 / !경고회수 닉네임 W-번호 사유 / !경고초기화 닉네임 사유 / !강퇴대상"
def _get(table, **params):
    return fb._req("GET", "/" + table, params=params) or []
def _member(name):
    rows = _get("members", select="id,name,active", name="eq."+name, limit="2")
    if len(rows)!=1:
        raise ValueError("정확한 회원 닉네임을 입력해주세요.")
    return rows[0]
def _history(mid):
    return _get("member_warnings", select="*", member_id="eq."+mid, order="id.desc", limit="1000")
def _summary(rows):
    n=sum(not x["revoked_at"] for x in rows)
    return f"누적 경고 {n}회" + (" · 🚨 강퇴대상" if n>=3 else "")
def _format(rows):
    return "\n".join(f'W-{x["id"]} | {x["issued_at"][:10]} | {x["reason"]}'+(f' (회수: {x["revoke_reason"]})' if x["revoked_at"] else "") for x in rows[:30]) or "기록 없음"
def handle(chat, command, arg, admin_room):
    if command not in COMMANDS and not (command=="!도움말" and arg.strip()=="경고"):
        return False
    room=str(chat.room.id)
    def reply(msg):
        chat.api.reply(room,msg)
    if command=="!도움말":
        reply(HELP+"\n!내경고: 웹페이지에서 본인만 조회")
        return True
    if command=="!내경고":
        reply("개인 경고 사유는 모임페이지 /member-warnings에서 비공개 확인해주세요.")
        return True
    if not admin_helper.is_admin(chat=chat):
        reply("등록된 운영진만 사용할 수 있습니다.")
        return True
    # irispy dispatch is restricted to the configured main/admin rooms.
    if room!=str(admin_room) and command!="!경고":
        reply("상세 조회 및 경고 관리는 운영진방에서 이용해주세요.")
        return True
    try:
        uid=str(chat.sender.id)
        if command in ("!경고목록","!강퇴대상"):
            rows=_get("member_warnings",select="member_id,members(name)",revoked_at="is.null",limit="1000")
            if len(rows)>=1000: raise ValueError("조회 한도 초과: 웹에서 확인해주세요.")
            counts={}
            for x in rows:
                k=x["member_id"]
                counts[k]=(x["members"]["name"],counts.get(k,("",0))[1]+1)
            reply("📋 경고 현황\n"+"\n".join(f"{n}: {c}회" for n,c in sorted(counts.values(),key=lambda v:-v[1]) if command!="!강퇴대상" or c>=3))
            return True
        parts=arg.strip().split(maxsplit=1)
        if not parts: raise ValueError(HELP)
        m=_member(parts[0])
        if command in ("!경고조회","!경고이력"):
            rows=_history(m["id"])
            if len(rows)>=1000: raise ValueError("조회 한도 초과")
            reply(m["name"]+" · "+_summary(rows)+"\n"+_format(rows if command=="!경고이력" else [x for x in rows if not x["revoked_at"]]))
            return True
        if len(parts)!=2: raise ValueError(HELP)
        action={"!경고":"issue","!경고회수":"revoke","!경고초기화":"reset"}[command]
        reason=parts[1]
        wid=None
        if action=="revoke":
            w,reason=reason.split(maxsplit=1)
            wid=int(w.upper().removeprefix("W-"))
        if action=="reset":
            profile=fb._linked_profile(uid)
            if not profile or profile["role"]!="owner": raise ValueError("방장만 초기화할 수 있습니다.")
        msgid=str(getattr(chat.message,"id","") or getattr(chat.message,"log_id","") or "")
        if not msgid: raise ValueError("메시지 ID 확인 불가. 중복 방지를 위해 저장하지 않았습니다.")
        result=fb._rpc("member_warning_change",{"p_member":m["id"],"p_action":action,"p_reason":reason,"p_actor":str(chat.sender.name)+" ("+uid+")","p_source":"bot","p_request":"bot:"+room+":"+msgid,"p_warning":wid})
        reply(f'✅ {result["name"]} · 누적 경고 {result["count"]}회'+(" · 🚨 강퇴대상" if result["kick_target"] else ""))
    except ValueError as e:
        reply(str(e))
    except Exception:
        reply("경고 처리 결과를 확인할 수 없습니다. 경고이력을 먼저 조회해주세요.")
    return True

def start(bot, admin_room):
    def loop():
        while True:
            try:
                rows=_get("member_warning_outbox",select="id,payload",delivered_at="is.null",order="id.asc",limit="20")
                for row in rows:
                    p=row["payload"]
                    msg=f'{"🚨 강퇴대상 발생" if p["crossed_threshold"] else "📋 경고 변경"}\n{p["name"]} · {p["before"]} → {p["count"]}회\n사유: {p["reason"]}\n처리: {p["actor"]}\n알림번호: {row["id"]}'
                    bot.api.reply(str(admin_room),msg)
                    fb._req("PATCH","/member_warning_outbox",params={"id":"eq."+str(row["id"])},data={"delivered_at":time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())})
            except Exception:
                pass
            time.sleep(15)
    threading.Thread(target=loop,daemon=True,name="warning-outbox").start()

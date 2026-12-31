"use client";

// 🃏 텍사스 홀덤 (점수 내기 · 자유 입퇴장 · 2~6명)
// 앉을 때 봇이 💎 1,000점을 차감하고, 일어나면 남은 칩을 점수로 돌려준다 (딴 금액의 10% 수수료)
// 🎫 티켓 1장 = 1시간 이용권 (그 안에는 다시 앉아도 티켓이 들지 않는다)
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../lib/supabase";
import { BUY_IN, showdownOpen, type Action, type Card, type Table } from "../lib/holdem";
import { copyInviteLink } from "./copyInvite";
import { useGameViewport } from "./useGameViewport";
import { HoldemTableView, type HoldemEmote } from "./HoldemGame";
import TicketBuy from "./TicketBuy";
import { holdemTableLabel, holdemTableNumbers } from "../lib/holdemNo";
import { EMOTE_COOLDOWN_MS, EMOTE_SHOW_MS, type EmoteKind } from "./OmokEmotes";
import { EMOTES2 } from "./EmotesV2";
const isHoldemEmote = (v: unknown): v is EmoteKind => EMOTES2.some((e) => e.kind === v);

// 안내 문구는 잠깐 보였다가 사라진다
function useAutoClear(value: string, clear: (v: string) => void, ms: number) {
  useEffect(() => {
    if (!value) return;
    const timer = window.setTimeout(() => clear(""), ms);
    return () => window.clearTimeout(timer);
  }, [value, clear, ms]);
}

type TableRow = {
  id: string;
  status: "waiting" | "playing" | "closed";
  host_member: string;
  host_name: string;
  is_friendly: boolean;
  max_seats: number;
  view: Table;
  hand_no: number;
  turn_deadline: string | null;
  next_hand_at: string | null;
  created_at: string;
  version?: number; // 저장할 때마다 1씩 오른다 (오래된 응답 거르기)
  updated_at?: string;
};
type SeatRow = {
  id: string;
  table_id: string;
  member_id: string;
  name: string;
  status: "escrow" | "seated" | "left" | "failed" | "cancelled";
  buy_in: number;
  is_friendly: boolean;
  escrow_state: string;
  escrow_note: string | null;
  cash_out: number | null;
  hands: number;
  settle_state: string;
  payout: number | null;
  fee: number | null;
  created_at: string;
  left_at: string | null;
  rebuy_state?: string;
  rebuy_note?: string | null;
  rebuy_want?: number | null;
  rebuy_total?: number;
  renew_state?: string;
  seated_at?: string | null;
  pass_until?: string | null;
};

const TABLE_COLUMNS = "id,status,host_member,host_name,is_friendly,max_seats,view,hand_no,turn_deadline,next_hand_at,created_at,version,updated_at";
const SEAT_BASE = "id,table_id,member_id,name,status,buy_in,is_friendly,escrow_state,escrow_note,cash_out,hands,settle_state,payout,fee,created_at,left_at";
const SEAT_COLUMNS = `${SEAT_BASE},rebuy_state,rebuy_note,rebuy_want,rebuy_total,renew_state,seated_at,pass_until`;
const SEAT_REBUY = `${SEAT_BASE},rebuy_state,rebuy_note,rebuy_want,rebuy_total`;
// 자리 기록 읽기 (충전 칸이 아직 DB에 없으면 그 칸 없이)
async function readSeats(build: (columns: string) => PromiseLike<{ data: unknown; error: { code?: string } | null }>) {
  let result = await build(SEAT_COLUMNS);
  if (result.error?.code === "42703") result = await build(SEAT_REBUY);
  if (result.error?.code === "42703") result = await build(SEAT_BASE);
  return ((result.data ?? []) as SeatRow[]);
}
const WIN_FEE = 0.1; // 봇(holdem_bridge.py HOLDEM_FEE)과 같아야 한다
// 🎫 이 자리에서 티켓을 썼는지. 티켓을 쓰면 봇이 앉는 순간 이용 시간을 '지금 + 1시간'으로 만든다.
// 이미 남아 있던 이용 시간으로 앉은 자리는 끝 시각이 1시간보다 가깝다 (티켓을 쓰지 않았으니 환불할 티켓도 없다)
function usedTicket(seat: SeatRow) {
  if (!seat.pass_until || !seat.seated_at) return !seat.is_friendly;
  return new Date(seat.pass_until).getTime() - new Date(seat.seated_at).getTime() >= 3600_000 - 15_000;
}
function noHandText(seat: SeatRow) {
  const ticket = usedTicket(seat);
  if (seat.is_friendly) return ticket ? "한 판도 안 해서 🎫 티켓 환불" : "한 판도 안 해서 변동 없음";
  return ticket ? "한 판도 안 해서 💎 점수 · 🎫 티켓 모두 환불" : "한 판도 안 해서 💎 점수 환불 (남은 이용 시간으로 앉아 🎫 티켓은 쓰지 않았어요)";
}

// 🎫 내 이용권 끝 시각 (15초마다 확인) + 1초마다 남은 시간
function usePass(memberId: string) {
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const read = async () => {
      const { data } = await supabase.from("holdem_passes").select("expires_at").eq("member_id", memberId).maybeSingle();
      setUntil(data?.expires_at ? new Date(data.expires_at as string).getTime() : null);
    };
    void read();
    const timer = window.setInterval(() => void read(), 15000);
    return () => window.clearInterval(timer);
  }, [memberId]);
  const live = until !== null && until > now;
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);
  if (!live || until === null) return { left: 0, text: "" };
  const left = Math.floor((until - now) / 1000);
  return { left, text: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` };
}
const fmt = (n: number) => n.toLocaleString("ko-KR");

type HoldemReply = { ok: boolean; error?: string; id?: string; hole?: Card[]; handNo?: number; changed?: boolean; cards?: Record<string, Card[]> };
const backgroundRequests = new Map<string, Promise<HoldemReply>>();
const backgroundRetry = new Map<string, { failures: number; until: number }>();

function callHoldem(payload: Record<string, unknown>): Promise<HoldemReply> {
  const action = payload.action;
  if (action !== "tick" && action !== "sweep") return sendHoldem(payload);
  const key = action === "sweep" ? "sweep" : `tick:${String(payload.tableId ?? "")}`;
  const pending = backgroundRequests.get(key);
  if (pending) return Promise.resolve({ ok: true, changed: false });
  if ((backgroundRetry.get(key)?.until ?? 0) > Date.now()) return Promise.resolve({ ok: true, changed: false });
  const task = sendHoldem(payload).then((result) => {
    if (result.ok) backgroundRetry.delete(key);
    else {
      const failures = (backgroundRetry.get(key)?.failures ?? 0) + 1;
      backgroundRetry.set(key, { failures, until: Date.now() + Math.min(60000, 5000 * 2 ** Math.min(failures - 1, 4)) });
    }
    return result;
  }).finally(() => { backgroundRequests.delete(key); });
  backgroundRequests.set(key, task);
  return task;
}

async function sendHoldem(payload: Record<string, unknown>): Promise<HoldemReply> {
  try {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "로그인이 필요합니다." } as { ok: boolean; error?: string; id?: string; hole?: Card[]; handNo?: number; changed?: boolean; cards?: Record<string, Card[]> };
  const response = await fetch("/api/holdem", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  if (!response.ok && response.status >= 500) return { ok: false, error: "서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요." };
  return (await response.json().catch(() => ({ ok: false, error: "응답 오류" }))) as {
    ok: boolean;
    error?: string;
    id?: string;
    hole?: Card[];
    handNo?: number;
    changed?: boolean;
    cards?: Record<string, Card[]>; // 👀 관전자용 손패 (watchCards)
  };
  } catch {
    return { ok: false, error: "서버 연결이 불안정합니다. 잠시 후 다시 시도해 주세요." };
  }
}

// 멈춘 테이블 정리 요청 (로비 · 게임 목록을 열어 둔 사람 누구든, 20초에 한 번)
let lastSweep = 0;
export function sweepHoldem() {
  if (Date.now() - lastSweep < 20000) return;
  lastSweep = Date.now();
  void callHoldem({ action: "sweep" });
}

// 일어날 때 받는 점수 (친선은 점수 없음)
export function seatResult(seat: SeatRow) {
  const paid = seat.buy_in + (seat.rebuy_total ?? 0); // 바이인 + 충전
  const out = seat.cash_out ?? 0;
  const fee = seat.fee ?? (seat.hands > 0 ? Math.floor(Math.max(0, out - paid) * WIN_FEE) : 0);
  const back = seat.payout ?? out - fee;
  return { paid, out, fee, back, net: back - paid };
}

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${fmt(Math.abs(n))}`;
const timeText = (value: string | null) => {
  if (!value) return "";
  const d = new Date(value);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

type Props = {
  onClose: () => void;
  onBack: () => void;
  currentMemberId: string;
  myPoints: number | null;
  myTickets: number | null;
  initialTableId?: string;
  myName?: string;
};

// 👻 관전해도 다른 사람 화면에 표시되지 않는 계정 (모임 봇)
const GHOST_WATCHERS = ["푸들봇"];
const isGhostWatcher = (name: string) => GHOST_WATCHERS.includes(name.replace(/\s/g, ""));

export default function HoldemOnline({ onClose, onBack, currentMemberId, myPoints, myTickets, initialTableId, myName = "" }: Props) {
  const [tableId, setTableId] = useState(initialTableId ?? "");
  if (tableId) {
    return <HoldemRoom key={tableId} tableId={tableId} currentMemberId={currentMemberId} myName={myName} myPoints={myPoints} myTickets={myTickets} onClose={onClose} onBack={() => setTableId("")} />;
  }
  return (
    <HoldemLobby
      currentMemberId={currentMemberId}
      myPoints={myPoints}
      myTickets={myTickets}
      onClose={onClose}
      onBack={onBack}
      onOpen={setTableId}
    />
  );
}

// ───────── 로비: 오목 · 알까기와 같은 모양 ─────────
function HoldemLobby({
  currentMemberId, myPoints, myTickets, onClose, onBack, onOpen,
}: {
  currentMemberId: string;
  myPoints: number | null;
  myTickets: number | null;
  onClose: () => void;
  onBack: () => void;
  onOpen: (id: string) => void;
}) {
  useGameViewport();
  const [tables, setTables] = useState<TableRow[]>([]);
  const [tableNos, setTableNos] = useState<Record<string, number>>({});
  const [records, setRecords] = useState<SeatRow[]>([]);
  const [mine, setMine] = useState<SeatRow[]>([]);
  const [myActive, setMyActive] = useState<SeatRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [info, setInfo] = useState("");
  useAutoClear(info, setInfo, 5000);
  const [showAll, setShowAll] = useState(false);
  const pass = usePass(currentMemberId);

  const load = useCallback(async () => {
    sweepHoldem();
    const [t, r, m, a] = await Promise.all([
      supabase.from("holdem_tables").select(TABLE_COLUMNS).in("status", ["waiting", "playing"]).order("created_at", { ascending: false }).limit(20),
      readSeats((c) => supabase.from("holdem_seats").select(c).eq("status", "left").eq("is_friendly", false).order("left_at", { ascending: false }).limit(30)),
      readSeats((c) => supabase.from("holdem_seats").select(c).eq("status", "left").eq("is_friendly", false).eq("member_id", currentMemberId).order("left_at", { ascending: false }).limit(200)),
      readSeats((c) => supabase.from("holdem_seats").select(c).eq("member_id", currentMemberId).in("status", ["escrow", "seated"]).limit(1)),
    ]);
    setTables((t.data ?? []) as TableRow[]);
    if ((t.data ?? []).length > 0) void holdemTableNumbers(supabase, (t.data ?? []) as TableRow[]).then(setTableNos);
    setRecords(r);
    setMine(m);
    setMyActive(a[0] ?? null);
  }, [currentMemberId]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 8000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function run(payload: Record<string, unknown>, done?: (id?: string) => void) {
    setBusy(true);
    setMessage("");
    const result = await callHoldem(payload);
    setBusy(false);
    if (result.ok) done?.(result.id);
    else setMessage(result.error ?? "처리하지 못했습니다.");
    void load();
  }

  const playersOf = (table: TableRow) => (table.view?.players ?? []).filter((p) => !p.empty);
  const waiting = tables.filter((table) => table.status === "waiting");
  const playing = tables.filter((table) => table.status === "playing");
  const myNet = mine.reduce((sum, seat) => sum + seatResult(seat).net, 0);
  const shown = records.slice(0, showAll ? records.length : 8);

  const tableCard = (table: TableRow) => {
    const players = playersOf(table);
    const full = players.length >= table.max_seats;
    const mineHere = myActive?.table_id === table.id;
    return (
      <div className="omokCard" key={table.id}>
        <div>
          <strong>{holdemTableLabel(tableNos[table.id])}</strong>
          <span>
            👥 {players.length}/{table.max_seats}명
            {table.status === "playing" ? ` · ${table.hand_no}번째 판` : ""}
            {players.length > 0 ? ` · ${players.map((p) => p.name).join(", ")}` : ""}
          </span>
        </div>
        <button
          className={`smallButton ${full && !mineHere ? "ghost" : ""}`}
          onClick={() => onOpen(table.id)}
        >
          {mineHere ? "입장" : full || myActive ? "관전" : "참가"}
        </button>
      </div>
    );
  };

  return (
    <div
      className="meetingModalBackdrop gameBackdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="meetingModal omokModal gameModal" role="dialog" aria-modal="true">
        <div className="meetingModalHeader">
          <div>
            <span>바이인 {fmt(BUY_IN)}점 · 2~6명 · 티켓 1장씩</span>
            <h2>🃏 텍사스 홀덤</h2>
          </div>
          <div className="gameHeaderActions">
            <button className="smallButton ghost" onClick={onBack}>← 게임</button>
            <button className="modalCloseButton" onClick={onClose}>×</button>
          </div>
        </div>

        {message && <div className="omokMessage">{message}</div>}
        {info && !message && <div className="omokMessage info">{info}</div>}

        <div className="omokLobby">
          <div className="omokMine">
            <span>내 점수 <strong>💎 {myPoints !== null ? fmt(myPoints) : "-"}</strong></span>
            <span>티켓 <strong>🎫 {myTickets ?? "-"}</strong></span>
            {pass.text && <span>이용 중 <strong className="hdPassText">⏱ {pass.text}</strong></span>}
          </div>

          {myActive && (
            <div className="omokCard highlight">
              <div>
                <strong>{myActive.status === "escrow" ? "봇이 점수·티켓 확인 중…" : "테이블에 앉아 있어요"}</strong>
                <span>💎 바이인 {fmt(myActive.buy_in)}점</span>
              </div>
              <div className="omokCardActions">
                <button className="smallButton" onClick={() => onOpen(myActive.table_id)}>테이블 보기</button>
                <button className="smallButton inviteButton" disabled={busy} onClick={() => void run({ action: "invite", tableId: myActive.table_id }, () => setInfo("📣 카톡방에 초대 메시지를 보냈어요. (봇이 몇 초 안에 올립니다)"))}>
                  📣 카톡방
                </button>
                <button className="smallButton ghost" onClick={() => void copyInviteLink("holdem", myActive.table_id).then(setInfo)}>🔗 링크</button>
              </div>
            </div>
          )}

          {!myActive && (
            <div className="omokCreate">
              <strong>새 테이블</strong>
              <button className="primaryButton" disabled={busy} onClick={() => void run({ action: "create", friendly: false }, (id) => id && onOpen(id))}>
                테이블 만들기 · 💎 {fmt(BUY_IN)}점{pass.text ? "" : " · 🎫 1장"}
              </button>
              <small>
                앉을 때 {fmt(BUY_IN)}점 · 티켓 1장을 내고 칩 {fmt(BUY_IN)}개로 시작해요. 아무 때나 일어나면 남은 칩을 점수로
                돌려받습니다 (딴 금액의 10% 수수료). 🎫 티켓 1장으로 1시간 동안 플레이할 수 있어요 (시간이 끝나면 티켓 1장으로
                자동 연장, 티켓이 없으면 그 판이 끝난 뒤 일어남). 한 판도 안 하고 일어나면 점수 · 티켓 모두 환불돼요 (남은 이용 시간으로 앉은 자리는 티켓을 쓰지 않아 점수만).
              </small>
            </div>
          )}

          <div className="omokSection">
            <strong>대기 중인 테이블</strong>
            {waiting.length === 0 && <span className="muted">열린 테이블이 없습니다.</span>}
            {waiting.map(tableCard)}
          </div>

          {playing.length > 0 && (
            <div className="omokSection">
              <strong>진행 중</strong>
              {playing.map(tableCard)}
            </div>
          )}

          <div className="omokSection">
            <strong>
              내 기록 · {mine.length}번
              {mine.length > 0 && <> · 누적 <b className={myNet >= 0 ? "hdPlus" : "hdMinus"}>{signed(myNet)}점</b></>}
            </strong>
            {mine.length === 0 && <span className="muted">아직 기록이 없습니다.</span>}
            {mine.slice(0, 5).map((seat) => <RecordRow key={seat.id} seat={seat} />)}
          </div>

          {records.length > 0 && (
            <div className="omokSection">
              <strong>
                최근 결과
                {!showAll && records.length > 8 && (
                  <button className="smallButton ghost recentMore" onClick={() => setShowAll(true)}>더 보기</button>
                )}
              </strong>
              {shown.map((seat) => <RecordRow key={seat.id} seat={seat} showName />)}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function RecordRow({ seat, showName }: { seat: SeatRow; showName?: boolean }) {
  const r = seatResult(seat);
  return (
    <div className="omokResultRow hdRecordRow">
      <span>
        {showName ? `${r.net > 0 ? "🏆 " : ""}${seat.name} ` : ""}
        {seat.hands === 0 ? <b>환불</b> : <b className={r.net >= 0 ? "hdPlus" : "hdMinus"}>{signed(r.net)}점</b>}
      </span>
      <em>
        💎 {fmt(r.paid)} → {fmt(r.out)} · {seat.hands}판{r.fee > 0 ? ` · 수수료 ${fmt(r.fee)}` : ""}
        <br />
        {timeText(seat.left_at)}
      </em>
    </div>
  );
}

// ───────── 테이블 ─────────
function HoldemRoom({
  tableId, currentMemberId, myName, myPoints, myTickets, onClose, onBack,
}: { tableId: string; currentMemberId: string; myName: string; myPoints: number | null; myTickets: number | null; onClose: () => void; onBack: () => void }) {
  const [row, setRow] = useState<TableRow | null>(null);
  const [tableNo, setTableNo] = useState<number | null>(null);
  const [seats, setSeats] = useState<SeatRow[]>([]);
  const [hole, setHole] = useState<{ handNo: number; cards: Card[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [info, setInfo] = useState("");
  const pass = usePass(currentMemberId);
  useAutoClear(info, setInfo, 5000);
  useAutoClear(message, setMessage, 8000);

  const [showTicket, setShowTicket] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false); // 좁은·낮은 화면에서 충전·나가기·초대 버튼 묶음 펼치기

  // 😀 감정표현 (오목과 같은 스티커 · 3초에 한 번)
  const [emotes, setEmotes] = useState<HoldemEmote[]>([]);
  const [emoteUntil, setEmoteUntil] = useState(0);
  const [, setTickNow] = useState(0);
  const emoteKey = useRef(0);
  const emoteChannel = useRef<ReturnType<typeof supabase.channel> | null>(null);
  // 👀 지금 이 테이블 화면을 보고 있는 사람 (실시간 · presence). 자리에 앉지 않은 사람 = 관전
  const [viewers, setViewers] = useState<Array<{ member: string; name: string }>>([]);
  const [showWatch, setShowWatch] = useState(false);
  const viewerKey = useRef(currentMemberId || `guest-${Math.random().toString(36).slice(2, 10)}`);
  const showEmote = useCallback((e: Omit<HoldemEmote, "key">) => {
    emoteKey.current += 1;
    const key = emoteKey.current;
    setEmotes((list) => [...list.filter((x) => x.member !== e.member).slice(-7), { ...e, key }]);
    window.setTimeout(() => setEmotes((list) => list.filter((x) => x.key !== key)), EMOTE_SHOW_MS);
  }, []);
  // ⚡ 누가 행동하면 그 화면이 같은 채널로 '바뀜' 신호를 보낸다 → 받은 화면은 바로 다시 읽는다
  //   (DB 변경 알림(postgres_changes)은 권한 확인 때문에 늦게 오거나 빠질 때가 있어, 5초 확인까지 기다리며 렉처럼 보였다 · 2026-11-17)
  const loadRef = useRef<() => void>(() => {});
  const pingOthers = useCallback(() => {
    void emoteChannel.current?.send({ type: "broadcast", event: "sync", payload: {} });
  }, []);
  useEffect(() => {
    const channel = supabase
      .channel(`holdem-emote-${tableId}`, { config: { broadcast: { self: false }, presence: { key: viewerKey.current } } })
      .on("broadcast", { event: "sync" }, () => loadRef.current())
      .on("broadcast", { event: "emote" }, ({ payload }) => {
        const data = payload as { kind?: unknown; member?: unknown; name?: unknown };
        if (!isHoldemEmote(data.kind) || typeof data.member !== "string") return;
        showEmote({ kind: data.kind, member: data.member, name: String(data.name ?? "").slice(0, 10) });
      })
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState<{ member?: string; name?: string }>();
        const seen = new Map<string, { member: string; name: string }>();
        for (const [key, metas] of Object.entries(state)) {
          const meta = metas[0];
          if (!meta) continue;
          if (isGhostWatcher(String(meta.name ?? ""))) continue; // 👻 새로고침 전 옛 화면이 보낸 접속 표시도 받는 쪽에서 뺀다
          const member = String(meta.member || key);
          if (!seen.has(member)) seen.set(member, { member, name: String(meta.name || "손님").slice(0, 12) });
        }
        setViewers([...seen.values()]);
      })
      .subscribe((status) => {
        // 👻 유령 관전 계정은 접속 표시를 하지 않는다. 회원 이름을 아직 못 읽었으면 '손님'으로 잠깐 뜨지 않게 기다린다 (이름이 오면 다시 연결됨)
        if (isGhostWatcher(myName) || (currentMemberId && !myName)) return;
        if (status === "SUBSCRIBED") void channel.track({ member: currentMemberId || viewerKey.current, name: myName || "손님" });
      });
    emoteChannel.current = channel;
    return () => {
      emoteChannel.current = null;
      void supabase.removeChannel(channel);
    };
  }, [tableId, showEmote, currentMemberId, myName]);

  // 테이블은 version 이 오르기만 한다 → 더 오래된 응답이 새 화면을 덮지 않게 · 같으면 그대로 둬서 다시 그리지 않게
  const applyRow = useCallback((next: TableRow) => {
    setRow((prev) => {
      if (!prev) return next;
      if ((next.version ?? 0) < (prev.version ?? 0)) return prev;
      if (next.version === prev.version && next.status === prev.status && next.updated_at === prev.updated_at) return prev;
      return next;
    });
  }, []);
  const seatsKey = useRef("");
  const loading = useRef(false);
  const again = useRef(false);
  const load = useCallback(async () => {
    // 동시에 여러 번 불려도 한 번에 하나만 (도는 중에 또 불리면 끝나고 한 번 더)
    if (loading.current) {
      again.current = true;
      return;
    }
    loading.current = true;
    try {
      do {
        again.current = false;
        const [t, s] = await Promise.all([
          supabase.from("holdem_tables").select(TABLE_COLUMNS).eq("id", tableId).maybeSingle(),
          readSeats((c) => supabase.from("holdem_seats").select(c).eq("table_id", tableId).order("created_at", { ascending: false }).limit(60)),
        ]);
        if (t.data) applyRow(t.data as TableRow);
        const key = JSON.stringify(s);
        if (key !== seatsKey.current) {
          seatsKey.current = key;
          setSeats(s);
        }
      } while (again.current);
    } finally {
      loading.current = false;
    }
  }, [tableId, applyRow]);
  loadRef.current = () => void load();

  useEffect(() => {
    if (row && tableNo === null) void holdemTableNumbers(supabase, [row]).then((nos) => setTableNo(nos[tableId] ?? null));
  }, [row, tableNo, tableId]);

  // 실시간 반영 (+ 끊겨도 5초마다)
  useEffect(() => {
    void load();
    const channel = supabase
      .channel(`holdem-${tableId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "holdem_tables", filter: `id=eq.${tableId}` }, (change) => {
        // 알림에 새 테이블이 통째로 들어 있으면 다시 읽지 않고 바로 쓴다
        const next = (change as { new?: Partial<TableRow> }).new;
        if (next && next.id === tableId && next.view && typeof next.version === "number") applyRow(next as TableRow);
        else void load();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "holdem_seats", filter: `table_id=eq.${tableId}` }, () => void load())
      .subscribe();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 8000);
    return () => {
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [load, tableId, applyRow]);

  const view = row?.view;
  const meIndex = view?.players?.findIndex((p) => p.member === currentMemberId && !p.empty) ?? -1;
  const mySeat = seats.find((seat) => seat.member_id === currentMemberId && (seat.status === "escrow" || seat.status === "seated")) ?? null;
  const lastLeft = seats.find((seat) => seat.member_id === currentMemberId && seat.status === "left");
  const lastFailed = seats.find((seat) => seat.member_id === currentMemberId && seat.status === "failed");

  // 내 손패: 판이 바뀌면 받아 온다
  const handNo = view?.handNo ?? 0;
  const inHand = meIndex >= 0 && !!view && (view.players[meIndex]?.hole.length ?? 0) > 0;
  useEffect(() => {
    if (!inHand || hole?.handNo === handNo) return;
    let cancelled = false;
    void callHoldem({ action: "cards", tableId }).then((result) => {
      if (!cancelled && result.ok && result.handNo === handNo && result.hole?.length === 2) setHole({ handNo, cards: result.hole });
    });
    return () => {
      cancelled = true;
    };
  }, [inHand, handNo, hole?.handNo, tableId]);

  // 👀 관전 중이면: '관전자에게 보여주기' 를 켠 사람의 카드를 받아 온다 (판이 바뀌거나 켜고 끈 사람이 바뀌면)
  //    앉아 있거나 자리를 신청한 사람은 받지 않는다 (서버도 막는다)
  const [watchCards, setWatchCards] = useState<{ handNo: number; cards: Record<string, Card[]> } | null>(null);
  const watching = meIndex < 0 && !mySeat && !!currentMemberId;
  const showingKey = (view?.players ?? []).filter((p) => !p.empty && !p.out && p.showWatchers && p.hole.length > 0).map((p) => p.id).join(",");
  useEffect(() => {
    if (!watching || !showingKey || !handNo) {
      setWatchCards(null);
      return;
    }
    let cancelled = false;
    void callHoldem({ action: "watchCards", tableId }).then((result) => {
      if (!cancelled && result.ok && result.handNo === handNo) setWatchCards({ handNo, cards: result.cards ?? {} });
    });
    return () => {
      cancelled = true;
    };
  }, [watching, showingKey, handNo, tableId]);

  // 시간 초과 · 다음 판 · 새로 앉은 사람: 누구 화면이든 서버에 '진행' 요청 (봇도 따로 한다)
  const lastTick = useRef(0);
  useEffect(() => {
    if (!row || row.status === "closed") return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      const deadline = row.turn_deadline ? new Date(row.turn_deadline).getTime() + 1600 : Infinity;
      const nextHand = row.next_hand_at ? new Date(row.next_hand_at).getTime() + 300 : Infinity;
      const left = new Set(row.view?.leftSeats ?? []);
      const newcomer = seats.some(
        (seat) => seat.status === "seated" && !left.has(seat.id) && !row.view?.players?.some((p) => p.seatId === seat.id),
      );
      const waitingStart = row.status === "waiting" && (row.view?.players ?? []).filter((p) => !p.empty && p.chips > 0).length >= 2;
      if ((now > deadline || now > nextHand || newcomer || waitingStart) && now - lastTick.current > 2500) {
        lastTick.current = now;
        void callHoldem({ action: "tick", tableId }).then((result) => {
          if (result.ok && result.changed) {
            void load();
            pingOthers();
          }
        });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [row, seats, tableId, load, pingOthers]);

  async function run(payload: Record<string, unknown>, done?: () => void) {
    setBusy(true);
    setMessage("");
    const result = await callHoldem({ tableId, ...payload });
    setBusy(false);
    if (!result.ok) setMessage(result.error ?? "처리하지 못했습니다.");
    else {
      done?.();
      pingOthers();
    }
    void load();
  }
  const onAct = (action: Action) => void run({ action: "act", type: action.type, to: action.to ?? 0, handNo });
  const onEmote = (kind: EmoteKind) => {
    const now = Date.now();
    if (now < emoteUntil) return;
    setEmoteUntil(now + EMOTE_COOLDOWN_MS);
    // 남은 초 표시를 줄여 가며 보여 준다
    for (let s = 1; s <= EMOTE_COOLDOWN_MS / 1000; s += 1) window.setTimeout(() => setTickNow(Date.now()), s * 1000);
    const name = (meIndex >= 0 ? view?.players?.[meIndex]?.name : myName) || "관전";
    const payload = { kind, member: currentMemberId, name };
    showEmote(payload);
    if (meIndex < 0 && isGhostWatcher(myName)) return; // 👻 관전 중 감정표현도 내 화면에만
    void emoteChannel.current?.send({ type: "broadcast", event: "emote", payload });
  };

  if (!row || !view?.players) {
    return (
      <div className="meetingModalBackdrop gameBackdrop" role="presentation">
        <section className="meetingModal gameModal" role="dialog" aria-modal="true">
          <p className="muted">테이블을 불러오는 중…</p>
          <button className="smallButton ghost" onClick={onBack}>‹ 목록</button>
        </section>
      </div>
    );
  }

  const me = meIndex >= 0 ? view.players[meIndex] : null;
  const seatedCount = view.players.filter((p) => !p.empty).length;
  const pendingCount = seats.filter((seat) => seat.status === "escrow").length;
  const full = seatedCount + pendingCount >= row.max_seats;
  const money = row.is_friendly ? "🤝 친선 (점수 없음)" : `💎 바이인 ${fmt(BUY_IN)}점`;
  // 👀 관전자: 화면을 보고 있는데 자리에 없는 사람
  const seatedMembers = new Set(view.players.filter((p) => !p.empty).map((p) => p.member));
  const watchers = viewers.filter((v) => !seatedMembers.has(v.member));
  const watchChip = watchers.length > 0 ? (
    <span className="hdWatchWrap">
      <button className="hdWatch" onClick={() => setShowWatch((v) => !v)} title="관전 중인 사람" aria-expanded={showWatch}>
        👀 <span className="hdWatchName">{watchers[0].name}{watchers.length > 1 ? ` 외 ${watchers.length - 1}` : ""}</span><span className="hdWatchCount">{watchers.length}</span>
      </button>
      {showWatch && (
        <span className="hdWatchList" role="list">
          <strong>관전 중 {watchers.length}명</strong>
          {watchers.map((w) => <span key={w.member} role="listitem">{w.member === currentMemberId ? `${w.name} (나)` : w.name}</span>)}
        </span>
      )}
    </span>
  ) : null;
  const closed = row.status === "closed";
  // 🃏 이번 판에 카드를 받았고, 판이 끝났는데 아직 공개되지 않았으면 공개할 수 있다
  const hadCards = !!me && !me.out && me.hole.length > 0 && handNo > 0;
  const autoOpen = !!me && showdownOpen(view) && !me.folded && !me.out; // 쇼다운에서 어차피 공개됨
  const canShowNow = hadCards && view.stage === "showdown" && !me?.shown && !me?.showAfter && !autoOpen;

  // 📣 카톡방에 초대: 위쪽 음량 버튼 옆 아이콘 (자리가 다 찼거나 닫히면 흐리게 · 없애면 옆 버튼이 밀린다)
  const inviteButton = (
    <button
      className="hdIconBtn hdInviteBtn"
      disabled={busy || closed || full}
      aria-label="카톡방에 초대"
      title={full ? "자리가 다 찼어요" : "카톡방에 초대"}
      onClick={() => void run({ action: "invite" }, () => setInfo("📣 카톡방에 초대 메시지를 보냈어요. (봇이 몇 초 안에 올립니다)"))}
    >
      📣
    </button>
  );

  // 내 차례가 아닐 때 버튼 줄
  const idleBar = ({ handOver }: { handOver: boolean; resultShown: boolean }) => {
    if (closed) return <span className="hdWait">닫힌 테이블입니다</span>;
    if (!mySeat && !me) {
      return (
        <button className="next" disabled={busy || full} onClick={() => void run({ action: "sit" }, () => setInfo("🪑 자리를 신청했어요. 봇이 점수를 확인하면 앉습니다."))}>
          {full ? "자리가 다 찼어요 (관전 중)" : `앉기 · 💎 ${fmt(BUY_IN)}점${pass.text ? "" : " · 🎫 1장"}`}
        </button>
      );
    }
    if (mySeat?.status === "escrow") {
      return (
        <span className="hdWait">
          봇이 점수 · 티켓을 확인하는 중<i className="hdDots" aria-hidden="true" />
          <button className="smallButton ghost" disabled={busy} onClick={() => void run({ action: "leave" })}>취소</button>
        </span>
      );
    }
    // 🃏 판이 끝나면 '내 카드 공개' (누르면 바로 모두에게 공개 · 쇼다운에서 이미 공개된 사람은 없음)
    if (handOver && canShowNow) {
      return (
        <button className="next hdShowBtn" disabled={busy} onClick={() => void run({ action: "show", handNo })}>
          🃏 내 카드 공개
        </button>
      );
    }
    if (row.status === "waiting") {
      return <span className="hdWait">참가자를 기다리는 중 ({seatedCount}명) · 2명부터 시작해요</span>;
    }
    if (handOver) return null;
    return null;
  };

  // 내 자리 버튼: 충전 · 나가기 예약 · 지금 일어나기
  const myChips = me ? me.chips + (me.pendingChips ?? 0) : 0;
  const rebuyBusy = mySeat?.rebuy_state === "requested" || mySeat?.rebuy_state === "locking";
  const seatTools = me ? (
    <div className="hdSeatTools">
      {me.leaving ? (
        <button className="smallButton" disabled={busy} onClick={() => void run({ action: "back" })}>↩ 계속하기</button>
      ) : (
        <>
          <button
            className="smallButton rebuy"
            disabled={busy || rebuyBusy || (myChips >= BUY_IN && !me.rebuyQueued)}
            aria-label={me.rebuyQueued ? "충전 예약 취소" : "충전"}
            title={myChips >= BUY_IN && !me.rebuyQueued ? `칩이 ${fmt(BUY_IN)}개보다 적을 때 충전할 수 있어요` : me.rebuyQueued ? "충전 예약 취소" : `충전 +${fmt(BUY_IN - myChips)}`}
            onClick={() => {
              if (me.rebuyQueued) {
                void run({ action: "rebuyCancel" }, () => setInfo("💎 충전 예약을 취소했어요."));
                return;
              }
              const inPlay = !me.folded && !me.out && view.stage !== "showdown";
              const want = BUY_IN - myChips;
              const text = inPlay
                ? `충전을 예약할까요?\n이번 판이 끝난 뒤 칩이 ${fmt(BUY_IN)}개보다 적으면 모자란 만큼만 점수에서 채워요.`
                : `칩을 ${fmt(BUY_IN)}개까지 채울까요?\n💎 ${fmt(want)}점이 듭니다. (점수가 모자라면 남은 점수 전부)`;
              if (!window.confirm(text)) return;
              void run({ action: "rebuy" }, () => setInfo(inPlay ? `💎 충전 예약 · 이번 판이 끝난 뒤 칩이 ${fmt(BUY_IN)}개보다 적으면 모자란 만큼만 채워요.` : "💎 충전을 신청했어요. 봇이 점수를 확인하면 칩이 들어옵니다."));
            }}
          >
            {rebuyBusy ? "💎 확인 중…" : me.rebuyQueued ? "💎 예약 취소" : "💎"}
          </button>
          <button
            className={`smallButton ${me.standAfter ? "" : "ghost"}`}
            disabled={busy || me.passStand}
            onClick={() => void run({ action: "reserve" }, () => setInfo(me.standAfter ? "⏳ 나가기 예약을 취소했어요." : "⏳ 나가기 예약 · 이번 판이 끝나면 일어나고 남은 칩을 점수로 돌려받아요."))}
          >
            {me.standAfter ? "⏳ 예약 취소" : "⏳ 나가기 예약"}
          </button>
          {/* 🃏 폴드한 뒤: 판이 끝나면 내 카드 공개 예약 (다시 누르면 취소) */}
          {hadCards && me.folded && view.stage !== "showdown" && (
            <button
              className={`smallButton ${me.showAfter ? "" : "ghost"}`}
              disabled={busy}
              onClick={() => void run({ action: "show", handNo }, () => setInfo(me.showAfter ? "🃏 공개 예약을 취소했어요." : "🃏 이번 판이 끝나면 내 카드를 모두에게 공개해요."))}
            >
              {me.showAfter ? "🃏 공개 예약 취소" : "🃏 끝나면 공개"}
            </button>
          )}
          {/* 👀 관전자에게 내 카드 보여주기 (다른 플레이어에게는 보이지 않음 · 앉아 있는 동안 유지) */}
          <button
            className={`smallButton ${me.showWatchers ? "watchOn" : "ghost"}`}
            disabled={busy}
            aria-pressed={!!me.showWatchers}
            title="관전 중인 사람에게만 내 카드를 보여줍니다. 같은 테이블 플레이어에게는 보이지 않아요."
            onClick={() => void run({ action: "watchShow" }, () => setInfo(me.showWatchers ? "👀 관전자에게 카드 보여주기를 껐어요." : "👀 관전자에게 내 카드를 보여줘요. (다른 플레이어에게는 안 보여요)"))}
          >
            👀 관전공개
          </button>
          <button
            className="smallButton ghost stand"
            disabled={busy}
            onClick={() => {
              const inPlay = !me.folded && !me.out && view.stage !== "showdown";
              if (inPlay && !window.confirm("지금 판은 자동으로 폴드되고, 남은 칩을 점수로 돌려받습니다. 바로 일어날까요?\n(이번 판을 끝까지 하려면 '나가기 예약')")) return;
              void run({ action: "leave" }, () => setInfo("🚪 일어났어요. 남은 칩은 봇이 점수로 돌려줍니다."));
            }}
          >
            🚪 지금 퇴장
          </button>
        </>
      )}
    </div>
  ) : null;

  const lastLeftResult = lastLeft && !mySeat ? seatResult(lastLeft) : null;
  const notice = (
    <div className={`hdNotice ${menuOpen ? "menuOpen" : ""}`}>
      {seatTools && (
        <button className="smallButton ghost hdMoreToggle" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
          {menuOpen ? "▾ 닫기" : "⋯ 메뉴 (충전 · 나가기)"}
        </button>
      )}
      <div className="hdMore" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) window.setTimeout(() => setMenuOpen(false), 150); }}>
      {seatTools}
      </div>
      <div className="hdToasts">
      {message && <div className="omokMessage">{message}</div>}
      {info && !message && <div className="omokMessage info">{info}</div>}
      {me && (me.pendingChips ?? 0) > 0 && <div className="omokMessage info">💎 충전한 칩 {fmt(me.pendingChips ?? 0)}개는 이번 판이 끝나면 들어와요.</div>}
      {mySeat?.rebuy_state === "failed" && mySeat.rebuy_note && <div className="omokMessage">충전 실패: {mySeat.rebuy_note}</div>}
      {mySeat?.renew_state === "failed" && me && (
        <div className="hdPassAlert">
          <div>
            <strong>🎫 {pass.text ? `이용 시간 ${pass.text} 남음` : "이용 시간이 끝났어요"}</strong>
            <span>{pass.text ? "티켓이 없어 연장하지 못했어요" : "이번 판이 끝나면 자리에서 일어나요"}</span>
          </div>
          {(myTickets ?? 0) > 0 ? (
            <button className="smallButton" disabled={busy} onClick={() => void run({ action: "renewRetry" })}>연장하기</button>
          ) : (
            <button className="smallButton" onClick={() => setShowTicket(true)}>티켓 구매</button>
          )}
        </div>
      )}
      {/* 이용 시간이 1분 이하로 남았는데 티켓이 없으면, 끝나기 전에 그 자리에서 바로 살 수 있게 */}
      {me && !row.is_friendly && mySeat?.renew_state !== "failed" && pass.text && pass.left <= 60 && (myTickets ?? 0) <= 0 && (
        <div className="hdPassAlert">
          <div>
            <strong>🎫 이용 시간 {pass.text} 남음</strong>
            <span>티켓이 없어요. 지금 사면 끝나도 이어서 할 수 있어요</span>
          </div>
          <button className="smallButton" onClick={() => setShowTicket(true)}>티켓 구매</button>
        </div>
      )}
      {lastFailed && !mySeat && !me && <div className="omokMessage">자리 신청 실패: {lastFailed.escrow_note}</div>}
      {lastLeft && lastLeftResult && !me && (
        <div className="omokMessage info">
          지난 자리 · {lastLeft.hands === 0 ? noHandText(lastLeft) :lastLeft.is_friendly ? `칩 ${fmt(lastLeftResult.out)} (친선)` : `💎 ${fmt(lastLeftResult.paid)} → ${fmt(lastLeftResult.out)} · ${signed(lastLeftResult.net)}점${lastLeftResult.fee ? ` (수수료 ${fmt(lastLeftResult.fee)})` : ""}`}
          {lastLeft.settle_state !== "done" && !lastLeft.is_friendly && " · 봇이 지급 중"}
        </div>
      )}
      </div>
    </div>
  );

  return (
    <>
    <HoldemTableView
      labs
      table={view}
      meIndex={meIndex}
      myHole={hole && hole.handNo === handNo ? hole.cards : null}
      onAct={onAct}
      busy={busy}
      deadline={row.turn_deadline ? new Date(row.turn_deadline).getTime() : null}
      title={`${row.is_friendly ? "🤝 " : ""}${holdemTableLabel(tableNo)}`}
      subtitle={`${money} · 블라인드 ${view.sb}/${view.bb}${handNo ? ` · ${handNo}번째 판` : ""} · ${seatedCount}/${row.max_seats}명${meIndex < 0 ? " · 관전 중" : ""}`}
      headerExtra={
        <>
          {watchChip}
          {pass.text ? (
            <span className={`hdPass ${pass.left < 300 ? "low" : ""}`} title="티켓 이용 시간 (끝나면 티켓 1장으로 자동 연장)">
              {mySeat?.renew_state === "requested" || mySeat?.renew_state === "locking" ? "🎫 연장 중" : `🎫${pass.text}`}
            </span>
          ) : null}
        </>
      }
      soundExtra={inviteButton}
      idleBar={idleBar}
      notice={notice}
      onClose={onClose}
      onBack={onBack}
      emotes={emotes}
      onEmote={onEmote}
      emoteReadyIn={Math.max(0, emoteUntil - Date.now())}
      watchHoles={watching && watchCards?.handNo === handNo ? watchCards.cards : null}
    />
    {showTicket && createPortal(
      <TicketBuy
        myPoints={myPoints}
        myTickets={myTickets}
        onBought={() => { if (mySeat?.renew_state === "failed") void callHoldem({ action: "renewRetry", tableId }); }}
        onClose={() => setShowTicket(false)}
      />,
      document.body,
    )}
    </>
  );
}

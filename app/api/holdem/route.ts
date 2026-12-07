import { NextResponse } from "next/server";
import { getServerAdmin } from "../../../lib/server-admin";
import {
  FRIENDLY_TICKET_ERROR,
  fail,
  loadFriendlyPlayer,
  loadPlayer,
  requestInvite,
  requireMemberId,
  type Admin,
} from "../../../lib/gameServer";
import { BUY_IN, cardText, emptyTable, legal, publicView, showdownOpen, type Action, type Card, type Table } from "../../../lib/holdem";
import { IDLE_MINUTES, SEAT_ACTIVE, apply, step, type Ctx, type SeatRow, type TableStatus } from "../../../lib/holdemTable";

// 🃏 족보 보너스: 판이 막 끝났으면(ctx.bonuses — holdemTable afterChange 가 계산) 기록해 두고,
//   봇이 카톡 점수판에 지급한다 (holdem_bonuses). 같은 판 · 같은 사람은 표의 unique 로 한 번만.
//   실패해도 판 진행은 막지 않는다. 친선 · 시험 테이블은 없음.
async function recordHandBonuses(admin: Admin, row: TableRow, ctx: Ctx) {
  const bonuses = ctx.bonuses ?? [];
  if (!bonuses.length || row.is_friendly || row.is_test) return;
  try {
    const seatIds = bonuses.map((b) => b.seatId).filter((id): id is string => !!id);
    const { data: seatRows } = await admin.from("holdem_seats").select("id,uid").in("id", seatIds);
    const uidOf = new Map((seatRows ?? []).map((s) => [s.id as string, s.uid as string]));
    const rows = bonuses
      .map((b) => {
        if (!b.member || !b.seatId) return null;
        const uid = uidOf.get(b.seatId);
        const usable = !!uid && uid !== "friendly";
        return {
          table_id: row.id,
          hand_no: b.handNo,
          seat_id: b.seatId,
          member_id: b.member,
          name: b.name,
          uid: usable ? uid : null,
          hand: b.hand,
          cards: b.cards,
          points: b.points,
          state: usable ? "pending" : "skipped",
          note: usable ? null : "카톡 점수판 정보 없음",
        };
      })
      .filter((r): r is NonNullable<typeof r> => !!r);
    if (!rows.length) return;
    const { error } = await admin.from("holdem_bonuses").upsert(rows, { onConflict: "table_id,hand_no,member_id", ignoreDuplicates: true });
    if (error) console.error("holdem_bonuses", error.message);
  } catch (e) {
    console.error("holdem_bonuses", e);
  }
}

/*
 * 텍사스 홀덤 API (모든 쓰기는 여기서만 한다)
 *
 * 점수·티켓은 사이트가 직접 건드리지 않는다.
 *  · 자리 신청 → holdem_seats(escrow·requested) → 봇이 1000점 · 티켓 1장 차감 후 seated 로 바꾼다
 *  · 여기서 seated 자리를 테이블에 앉히고 판을 진행한다 (덱 · 손패는 holdem_secrets, 화면용은 holdem_tables.view)
 *  · 일어나면 left + cash_out(남은 칩) → 봇이 점수로 돌려준다 (딴 금액의 10% 수수료)
 *  · 🎫 티켓 1장 = 1시간 이용권 (holdem_passes). 이용권이 있으면 다시 앉아도 티켓이 들지 않는다
 * 시간 초과 · 다음 판 시작은 누구든(화면 · 봇) tick 을 부르면 처리된다.
 */

type TableRow = {
  id: string;
  status: TableStatus;
  host_member: string;
  host_name: string;
  is_friendly: boolean;
  is_test?: boolean;
  max_seats: number;
  version: number;
  turn_deadline: string | null;
  next_hand_at: string | null;
  updated_at: string;
};
const iso = (ms: number) => new Date(ms).toISOString();
const ms = (value: string | null) => (value ? new Date(value).getTime() : null);
const fmt = (n: number) => n.toLocaleString("ko-KR");

// 봇이 시간 초과 처리를 부를 때: 서비스 키로 확인
const botKeys = new Set<string>();
async function isBotKey(key: string) {
  if (!key) return false;
  if (key === process.env.SUPABASE_SERVICE_ROLE_KEY || botKeys.has(key)) return true;
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users?per_page=1`, {
      headers: { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) botKeys.add(key);
    return response.ok;
  } catch {
    return false;
  }
}

// ⚡ 봇이 판을 진행시켰을 때(모두 카톡으로 나가 있는 등) 보고 있는 화면들에 '바뀜' 신호를 바로 보낸다.
//   화면(HoldemOnline.tsx)은 holdem-emote-<테이블> 채널의 sync 신호를 받으면 곧바로 다시 읽는다.
//   예전: 봇이 진행한 변화는 DB 변경 알림이 늦거나 빠지면 5초 확인 때까지 화면이 그대로였다 (2026-11-26)
async function broadcastSync(tableId: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  try {
    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json", ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ messages: [{ topic: `holdem-emote-${tableId}`, event: "sync", payload: {} }] }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // 신호를 못 보내도 화면은 5초마다 스스로 다시 읽는다
  }
}

const SEAT_BASE = "id,table_id,member_id,name,status,buy_in,escrow_state";
async function load(admin: Admin, tableId: string) {
  const seatQuery = (columns: string) => admin.from("holdem_seats").select(columns).eq("table_id", tableId).in("status", SEAT_ACTIVE);
  const [table, secret, first] = await Promise.all([
    admin.from("holdem_tables").select("id,status,host_member,host_name,is_friendly,is_test,max_seats,version,turn_deadline,next_hand_at,updated_at").eq("id", tableId).maybeSingle(),
    admin.from("holdem_secrets").select("state,version").eq("table_id", tableId).maybeSingle(),
    seatQuery(`${SEAT_BASE},rebuy_state,rebuy_count,last_rebuy,pass_until,renew_state`),
  ]);
  // 새 칸이 아직 DB에 없으면(SQL 실행 전) 있는 칸만
  let seats = first;
  if (seats.error?.code === "42703") seats = await seatQuery(`${SEAT_BASE},rebuy_state,rebuy_count,last_rebuy`);
  if (seats.error?.code === "42703") seats = await seatQuery(SEAT_BASE);
  if (table.error || secret.error || seats.error) throw new Error("holdem database read failed");
  if (!table.data || !secret.data) return null;
  return {
    row: table.data as TableRow,
    state: secret.data.state as Table,
    version: secret.data.version as number,
    seats: (seats.data ?? []) as unknown as SeatRow[],
  };
}

const signature = (ctx: Ctx) =>
  JSON.stringify([ctx.t, ctx.status, ctx.turnDeadline, ctx.nextHandAt, [...ctx.seatUpdates.entries()]]);

async function save(admin: Admin, row: TableRow, version: number, ctx: Ctx) {
  const next = version + 1;
  const { data, error } = await admin
    .from("holdem_secrets")
    .update({ state: ctx.t, version: next })
    .eq("table_id", row.id)
    .eq("version", version)
    .select("table_id");
  if (error) throw new Error("holdem database write failed");
  if ((data ?? []).length !== 1) return false;
  const at = new Date().toISOString();
  // ★ 화면이 보는 테이블(view)을 먼저 저장하고, 자리 기록은 그 뒤에 한꺼번에 (예전: 자리 하나씩 차례로 저장한 뒤 테이블 → 화면이 늦게 바뀜, 2026-11-17)
  await admin
    .from("holdem_tables")
    .update({
      view: publicView(ctx.t),
      version: next,
      hand_no: ctx.t.handNo,
      status: ctx.status,
      turn_deadline: ctx.turnDeadline ? iso(ctx.turnDeadline) : null,
      next_hand_at: ctx.nextHandAt ? iso(ctx.nextHandAt) : null,
      updated_at: at,
      ...(ctx.status === "closed" ? { closed_at: at } : {}),
    })
    .eq("id", row.id)
    .lt("version", next);
  // ★ 자리 기록 저장이 실패해도 조용히 넘어가면 '테이블에선 나갔는데 자리는 앉아 있음' 으로 남아 새 자리를 못 앉고 점수도 환불이 안 된다
  //   (2026-12-07 DB 응답이 막힌 동안 숨차 · 차니). 실패한 것만 몇 번 다시 시도하고, 끝내 안 되면 기록을 남긴다.
  const pending = [...ctx.seatUpdates];
  for (let attempt = 0; attempt < 4 && pending.length; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    const results = await Promise.all(
      pending.map(async ([id, fields]) => {
        try {
          const { error } = await admin.from("holdem_seats").update({ ...fields, updated_at: at }).eq("id", id).eq("status", "seated");
          return !error;
        } catch {
          return false;
        }
      }),
    );
    for (let i = results.length - 1; i >= 0; i -= 1) if (results[i]) pending.splice(i, 1);
  }
  if (pending.length) console.error("holdem_seats 저장 실패", row.id, pending.map(([id]) => id).join(","));
  return true;
}

// 읽고 → 고치고 → (바뀌었으면) 저장. 동시에 누르면 다시 읽어서 한 번 더
async function mutate(
  admin: Admin,
  tableId: string,
  change: (ctx: Ctx, seats: SeatRow[], now: number) => string | null,
): Promise<{ ok: true; changed?: boolean } | { ok: false; error: string }> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const loaded = await load(admin, tableId);
    if (!loaded) return { ok: false, error: "테이블을 찾지 못했습니다." };
    const ctx: Ctx = {
      t: structuredClone(loaded.state),
      status: loaded.row.status,
      turnDeadline: ms(loaded.row.turn_deadline),
      nextHandAt: ms(loaded.row.next_hand_at),
      updatedAt: ms(loaded.row.updated_at) ?? Date.now(),
      seatUpdates: new Map(),
    };
    const before = signature(ctx);
    const error = change(ctx, loaded.seats, Date.now());
    if (error) return { ok: false, error };
    // changed: 화면이 다른 사람들에게 '바뀜' 신호를 보낼지 (tick 은 대부분 바뀐 것이 없다)
    if (signature(ctx) === before) return { ok: true, changed: false };
    if (await save(admin, loaded.row, loaded.version, ctx)) {
      await recordHandBonuses(admin, loaded.row, ctx);
      return { ok: true, changed: true };
    }
  }
  return { ok: false, error: "동시에 처리하는 중이었어요. 다시 눌러 주세요." };
}

// 🎫 아직 끝나지 않은 이용권이 있는지 (표가 아직 없으면 없는 것으로)
async function hasPass(admin: Admin, memberId: string) {
  const { data } = await admin.from("holdem_passes").select("expires_at").eq("member_id", memberId).maybeSingle();
  return !!data && new Date(data.expires_at as string).getTime() > Date.now() + 5000;
}

// 자리 신청 (봇이 점수 · 티켓을 차감하면 앉는다)
async function requestSeat(admin: Admin, memberId: string, table: { id: string; is_friendly: boolean }) {
  const { data: active } = await admin
    .from("holdem_seats")
    .select("id")
    .eq("member_id", memberId)
    .in("status", SEAT_ACTIVE)
    .limit(1);
  if ((active ?? []).length > 0) return "이미 다른 홀덤 테이블에 앉아 있습니다. 먼저 일어나 주세요.";

  let uid = "friendly";
  let name = "";
  if (table.is_friendly) {
    const player = await loadFriendlyPlayer(admin, memberId);
    if ("error" in player) return player.error;
    if (!player.free && player.tickets < 1) return FRIENDLY_TICKET_ERROR;
    uid = player.free ? "friendly" : player.uid;
    name = player.name;
  } else {
    const player = await loadPlayer(admin, memberId);
    if ("error" in player) return player.error;
    if (player.exp < BUY_IN) return `점수가 부족합니다. 바이인 ${fmt(BUY_IN)}점이 필요해요. (지금 ${fmt(player.exp)}점)`;
    if (player.tickets < 1 && !(await hasPass(admin, memberId))) return "티켓이 부족합니다. 카톡에서 !티켓구매 로 살 수 있습니다.";
    uid = player.uid;
    name = player.name;
  }
  const { error } = await admin.from("holdem_seats").insert({
    table_id: table.id,
    member_id: memberId,
    name,
    uid,
    buy_in: BUY_IN,
    is_friendly: table.is_friendly,
    escrow_state: "requested",
  });
  return error ? `자리 신청 실패: ${error.message}` : null;
}

const ACTIONS = ["fold", "check", "call", "raise", "allin"];

export async function POST(request: Request) {
  try {
    return await handlePost(request);
  } catch (error) {
    console.error("holdem request failed", error);
    return NextResponse.json({ ok: false, error: "서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
}

async function handlePost(request: Request) {
  const admin = getServerAdmin();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");
  const tableId = typeof body.tableId === "string" ? body.tableId : "";

  // 봇: 시간 초과 · 다음 판 진행 (로그인 없이 서비스 키로)
  if (action === "tick" && (await isBotKey(request.headers.get("x-bot-key") ?? ""))) {
    const result = await mutate(admin, tableId, (ctx, seats, now) => (step(ctx, seats, now), null));
    if (result.ok && result.changed) await broadcastSync(tableId);
    return NextResponse.json(result);
  }

  const auth = await requireMemberId(request, admin);
  if ("error" in auth) return fail(auth.error, auth.status);
  const memberId = auth.memberId;

  if (action === "sweep") {
    const nowIso = new Date().toISOString();
    const late = new Date(Date.now() - 3000).toISOString();
    const idle = new Date(Date.now() - (IDLE_MINUTES * 60 + 30) * 1000).toISOString();
    const { data: stale } = await admin
      .from("holdem_tables")
      .select("id")
      .or(`and(status.eq.playing,turn_deadline.lt.${late}),and(status.in.(playing,waiting),next_hand_at.lt.${late}),and(status.eq.waiting,updated_at.lt.${idle})`)
      .limit(5);
    for (const table of stale ?? []) await mutate(admin, table.id, (ctx, seats, now) => (step(ctx, seats, now), null));
    return NextResponse.json({ ok: true, swept: (stale ?? []).length, at: nowIso });
  }

  if (action === "create") {
    const { data: member } = await admin.from("members").select("name,active").eq("id", memberId).maybeSingle();
    if (!member?.active) return fail("활동 중인 회원만 할 수 있습니다.", 403);
    const friendly = body.friendly === true;
    const { data: table, error } = await admin
      .from("holdem_tables")
      .insert({ host_member: memberId, host_name: member.name, is_friendly: friendly, view: publicView(emptyTable()) })
      .select("id")
      .single();
    if (error || !table) return fail(`테이블을 만들지 못했습니다: ${error?.message ?? ""}`, 500);
    await admin.from("holdem_secrets").insert({ table_id: table.id, state: emptyTable(), version: 0 });
    const seatError = await requestSeat(admin, memberId, { id: table.id, is_friendly: friendly });
    if (seatError) {
      await admin.from("holdem_tables").update({ status: "closed", closed_at: new Date().toISOString() }).eq("id", table.id);
      return fail(seatError);
    }
    return NextResponse.json({ ok: true, id: table.id });
  }

  if (!tableId) return fail("테이블이 없습니다.");

  if (action === "sit") {
    const { data: table } = await admin.from("holdem_tables").select("id,status,is_friendly,max_seats").eq("id", tableId).maybeSingle();
    if (!table || table.status === "closed") return fail("닫힌 테이블입니다.");
    const { count } = await admin
      .from("holdem_seats")
      .select("id", { count: "exact", head: true })
      .eq("table_id", tableId)
      .in("status", SEAT_ACTIVE);
    if ((count ?? 0) >= table.max_seats) return fail("자리가 다 찼습니다.");
    const error = await requestSeat(admin, memberId, table);
    return error ? fail(error) : NextResponse.json({ ok: true });
  }

  if (action === "cards") {
    // 내 손패 (이번 판)
    const { data: secret } = await admin.from("holdem_secrets").select("state").eq("table_id", tableId).maybeSingle();
    const state = secret?.state as Table | undefined;
    const me = state?.players.find((p) => p.member === memberId && !p.empty);
    return NextResponse.json({ ok: true, handNo: state?.handNo ?? 0, hole: me && !me.out ? me.hole : [] });
  }

  if (action === "watchCards") {
    // 👀 관전자: '관전자에게 보여주기' 를 켠 사람의 이번 판 손패
    //    이 테이블에 앉아 있거나 자리를 신청 중인 사람에게는 주지 않는다 (상대 카드를 보면 안 되므로)
    const [{ data: secret }, { data: mine }] = await Promise.all([
      admin.from("holdem_secrets").select("state").eq("table_id", tableId).maybeSingle(),
      admin.from("holdem_seats").select("id").eq("table_id", tableId).eq("member_id", memberId).in("status", SEAT_ACTIVE).limit(1),
    ]);
    const state = secret?.state as Table | undefined;
    const cards: Record<string, Card[]> = {};
    const seated = (mine ?? []).length > 0 || !!state?.players.some((p) => p.member === memberId && !p.empty);
    if (state && !seated) {
      for (const p of state.players) if (!p.empty && !p.out && p.showWatchers && p.hole.length === 2) cards[String(p.id)] = p.hole;
    }
    return NextResponse.json({ ok: true, handNo: state?.handNo ?? 0, cards });
  }

  if (action === "watchShow") {
    // 👀 관전자에게 내 카드 보여주기 켜기 · 끄기 (다른 플레이어에게는 보이지 않는다)
    const result = await mutate(admin, tableId, (ctx) => {
      const me = ctx.t.players.find((p) => p.member === memberId && !p.empty);
      if (!me) return "자리에 앉아 있지 않습니다.";
      me.showWatchers = !me.showWatchers;
      ctx.t.log.push(me.showWatchers ? `👀 ${me.name} 관전자에게 카드 보여주기 켬` : `👀 ${me.name} 관전자에게 카드 보여주기 끔`);
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "show") {
    // 🃏 내 카드 공개: 판이 끝났으면 바로 공개, 판 도중이면 '끝나면 공개' 예약(다시 누르면 취소)
    const handNo = Number(body.handNo ?? -1);
    const result = await mutate(admin, tableId, (ctx, _seats, now) => {
      const t = ctx.t;
      const me = t.players.find((p) => p.member === memberId && !p.empty);
      if (!me) return "자리에 앉아 있지 않습니다.";
      if (t.handNo !== handNo || t.handNo === 0) return "이미 다음 판이 시작됐어요.";
      if (me.out || me.hole.length !== 2) return "이번 판에 받은 카드가 없습니다.";
      if (t.stage !== "showdown") {
        me.showAfter = !me.showAfter;
        return null;
      }
      if (me.shown || me.showAfter || (showdownOpen(t) && !me.folded)) return null; // 이미 공개됨
      me.shown = true;
      t.log.push(`🃏 ${me.name} 카드 공개 ${me.hole.map(cardText).join(" ")}`);
      // 다른 사람 화면에 보일 틈: 다음 판까지 3초는 남긴다
      if (ctx.nextHandAt !== null) ctx.nextHandAt = Math.max(ctx.nextHandAt, now + 3000);
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "invite") {
    const result = await requestInvite(admin, "holdem", tableId, memberId);
    return result.ok ? NextResponse.json({ ok: true }) : fail(result.error);
  }

  if (action === "tick") {
    const result = await mutate(admin, tableId, (ctx, seats, now) => (step(ctx, seats, now), null));
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "leave") {
    // 아직 봇이 차감 전이면 신청만 취소
    await admin
      .from("holdem_seats")
      .update({ status: "cancelled", escrow_state: "failed", escrow_note: "신청 취소", updated_at: new Date().toISOString() })
      .eq("table_id", tableId)
      .eq("member_id", memberId)
      .eq("status", "escrow")
      .eq("escrow_state", "requested");
    const result = await mutate(admin, tableId, (ctx, seats, now) => {
      step(ctx, seats, now);
      const me = ctx.t.players.find((p) => p.member === memberId && !p.empty);
      if (!me) return null;
      const seat = seats.find((s) => s.id === me.seatId);
      if (seat?.rebuy_state === "requested" || seat?.rebuy_state === "locking") return "충전을 처리하는 중이에요. 몇 초 뒤에 다시 눌러 주세요.";
      me.leaving = true;
      step(ctx, seats, now);
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "reserve") {
    // 나가기 예약 (다시 누르면 취소): 이번 판을 끝까지 하고 일어난다
    const result = await mutate(admin, tableId, (ctx, seats, now) => {
      step(ctx, seats, now);
      const me = ctx.t.players.find((p) => p.member === memberId && !p.empty);
      if (!me) return "자리에 앉아 있지 않습니다.";
      me.standAfter = !me.standAfter;
      ctx.t.log.push(me.standAfter ? `⏳ ${me.name} 나가기 예약` : `↩ ${me.name} 나가기 예약 취소`);
      step(ctx, seats, now);
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "rebuy") {
    // 충전: 칩을 1,000개까지 다시 채운다 (점수가 모자라면 남은 점수 전부)
    // 판에 참여 중이면 예약만 해 둔다 — 판이 끝난 뒤 칩이 모자랄 때만 그만큼 봇이 차감한다 (step)
    const loaded = await load(admin, tableId);
    if (!loaded) return fail("테이블을 찾지 못했습니다.");
    const me = loaded.state.players.find((p) => p.member === memberId && !p.empty);
    const seat = loaded.seats.find((s) => s.id === me?.seatId && s.status === "seated");
    if (!me || !seat) return fail("자리에 앉아 있지 않습니다.");
    if (me.leaving) return fail("일어나는 중에는 충전할 수 없습니다.");
    if (seat.rebuy_state === "requested" || seat.rebuy_state === "locking") return fail("이미 충전을 처리하는 중이에요.");
    const now = me.chips + (me.pendingChips ?? 0);
    if (now >= BUY_IN) return fail(`칩이 ${fmt(BUY_IN)}개 이상이면 충전할 수 없어요.`);
    const player = await loadPlayer(admin, memberId);
    if ("error" in player) return fail(player.error);
    if (player.exp < 1) return fail("충전할 점수가 없습니다.");
    let queued = false;
    const reserved = await mutate(admin, tableId, (ctx) => {
      const p = ctx.t.players.find((q) => q.member === memberId && !q.empty);
      if (!p) return "자리에 앉아 있지 않습니다.";
      queued = ctx.t.stage !== "showdown" && !p.folded && !p.out;
      if (queued) p.rebuyQueued = true;
      return null;
    });
    if (!reserved.ok) return fail(reserved.error);
    if (queued) return NextResponse.json({ ok: true, queued: true });
    const { data, error } = await admin
      .from("holdem_seats")
      .update({ rebuy_state: "requested", rebuy_want: BUY_IN - now, rebuy_note: null, updated_at: new Date().toISOString() })
      .eq("id", seat.id)
      .eq("status", "seated")
      .not("rebuy_state", "in", "(requested,locking)")
      .select("id");
    if (error || (data ?? []).length !== 1) return fail(`충전 요청 실패${error ? `: ${error.message}` : ""}`);
    return NextResponse.json({ ok: true, want: Math.min(BUY_IN - now, player.exp) });
  }

  if (action === "renewRetry") {
    // 🎫 티켓이 없어 실패한 이용 시간 연장을 다시 요청 (티켓을 산 뒤)
    const result = await mutate(admin, tableId, (ctx, seats, now) => {
      const p = ctx.t.players.find((q) => q.member === memberId && !q.empty);
      const seat = seats.find((s) => s.id === p?.seatId && s.status === "seated");
      if (!p || seat?.renew_state !== "failed") return null;
      p.renewRetryAt = now;
      ctx.seatUpdates.set(seat.id, { renew_state: "requested" });
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "rebuyCancel") {
    const result = await mutate(admin, tableId, (ctx) => {
      const p = ctx.t.players.find((q) => q.member === memberId && !q.empty);
      if (p) p.rebuyQueued = false;
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "back") {
    // 일어나기 취소 · 자리 비움 해제
    const result = await mutate(admin, tableId, (ctx) => {
      const me = ctx.t.players.find((p) => p.member === memberId && !p.empty);
      if (!me) return "자리에 없습니다.";
      me.leaving = false;
      me.strikes = 0;
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  if (action === "act") {
    const type = String(body.type ?? "");
    if (!ACTIONS.includes(type)) return fail("알 수 없는 행동입니다.");
    const to = Number(body.to ?? 0);
    const handNo = Number(body.handNo ?? -1);
    const result = await mutate(admin, tableId, (ctx, seats, now) => {
      step(ctx, seats, now);
      const t = ctx.t;
      const me = t.players.find((p) => p.member === memberId && !p.empty);
      if (!me) return "자리에 앉아 있지 않습니다.";
      if (t.handNo !== handNo || t.stage === "showdown" || t.turn !== me.id) return "지금은 내 차례가 아닙니다.";
      if (type === "check" && legal(t).toCall > 0) return "지금은 체크할 수 없습니다. (콜 또는 폴드)";
      me.strikes = 0;
      apply(ctx, type === "raise" ? { type: "raise", to } : { type: type as Action["type"] }, now);
      step(ctx, seats, now);
      return null;
    });
    return result.ok ? NextResponse.json(result) : fail(result.error);
  }

  return fail("알 수 없는 요청입니다.");
}

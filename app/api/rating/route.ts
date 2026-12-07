import { NextResponse } from "next/server";
import { getServerAdmin } from "../../../lib/server-admin";
import { fail, requireMemberId } from "../../../lib/gameServer";
import { computeRatings, type RatedGame } from "../../../lib/rating";

/**
 * 오목·알까기 레이팅 랭킹.
 *  GET /api/rating?kind=omok|alkkagi            → 누적 · 이번 달 랭킹
 *  GET /api/rating?kind=omok|alkkagi&game=<id>  → 그 대국의 레이팅 변동만
 * 테스트 대국 · 취소 · 판돈 잠금 실패는 빼고, 친선전은 넣는다.
 */

const TABLES = { omok: "omok_games", alkkagi: "alkkagi_games" } as const;

function monthStartKstIso() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 9 * 3600 * 1000;
  return new Date(start).toISOString();
}

async function loadGames(admin: ReturnType<typeof getServerAdmin>, table: string) {
  const games: RatedGame[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from(table)
      .select("id,host_member,guest_member,winner,finished_at,end_reason")
      .eq("status", "finished")
      .eq("is_test", false)
      .not("winner", "is", null)
      .not("guest_member", "is", null)
      .not("finished_at", "is", null)
      .order("finished_at", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      if (row.end_reason === "cancel" || row.end_reason === "escrow_failed") continue;
      games.push(row as RatedGame);
    }
    if (!data || data.length < 1000) break;
  }
  return games;
}

/** 🃏 홀덤 순수익 랭킹: 돌려받은 점수 - (앉은 점수 + 충전). 친선·테스트·정산 전은 뺀다. 봇 🃏 메달과 같은 기준. */
type HoldemSeatRow = { member_id: string | null; buy_in: number; rebuy_total: number | null; payout: number | null; hands: number | null; left_at: string };

async function holdemRanking(admin: ReturnType<typeof getServerAdmin>, me: string) {
  const seats: HoldemSeatRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("holdem_seats")
      .select("member_id,buy_in,rebuy_total,payout,hands,left_at")
      .eq("is_friendly", false)
      .eq("is_test", false)
      .eq("settle_state", "done")
      .not("left_at", "is", null)
      .not("member_id", "is", null)
      .order("left_at", { ascending: true })
      .range(from, from + 999);
    if (error) return fail(`기록을 불러오지 못했습니다: ${error.message}`, 500);
    seats.push(...((data ?? []) as HoldemSeatRow[]));
    if (!data || data.length < 1000) break;
  }
  const monthStart = monthStartKstIso();
  const build = (rows: HoldemSeatRow[]) => {
    const table = new Map<string, { memberId: string; net: number; hands: number; sessions: number; winSessions: number }>();
    for (const row of rows) {
      const id = row.member_id as string;
      const entry = table.get(id) ?? { memberId: id, net: 0, hands: 0, sessions: 0, winSessions: 0 };
      const net = (row.payout ?? 0) - row.buy_in - (row.rebuy_total ?? 0);
      entry.net += net;
      entry.hands += row.hands ?? 0;
      entry.sessions += 1;
      if (net > 0) entry.winSessions += 1;
      table.set(id, entry);
    }
    return [...table.values()].sort((a, b) => b.net - a.net || b.hands - a.hands);
  };
  const all = build(seats);
  const month = build(seats.filter((row) => row.left_at >= monthStart));
  const ids = [...new Set(all.map((row) => row.memberId))];
  const names: Record<string, string> = {};
  if (ids.length) {
    const { data } = await admin.from("members").select("id,name").in("id", ids);
    for (const member of data ?? []) names[member.id as string] = member.name as string;
  }
  return NextResponse.json({ ok: true, me, names, all, month, minHands: 30 });
}

export async function GET(request: Request) {
  const admin = getServerAdmin();
  const auth = await requireMemberId(request, admin);
  if ("error" in auth) return fail(auth.error, auth.status);

  const url = new URL(request.url);
  if (url.searchParams.get("kind") === "holdem") return holdemRanking(admin, auth.memberId);
  const kind = url.searchParams.get("kind") as keyof typeof TABLES;
  if (!TABLES[kind]) return fail("게임 종류가 올바르지 않습니다.");

  let games: RatedGame[];
  try {
    games = await loadGames(admin, TABLES[kind]);
  } catch (error) {
    return fail(`기록을 불러오지 못했습니다: ${(error as Error).message}`, 500);
  }

  const all = computeRatings(games);
  const gameId = url.searchParams.get("game");
  if (gameId) return NextResponse.json({ ok: true, change: all.changes[gameId] ?? null });

  const monthStart = monthStartKstIso();
  const month = computeRatings(games.filter((game) => game.finished_at >= monthStart));

  const ids = new Set([...all.rows.map((row) => row.memberId)]);
  const names: Record<string, string> = {};
  if (ids.size) {
    const { data } = await admin.from("members").select("id,name").in("id", [...ids]);
    for (const member of data ?? []) names[member.id as string] = member.name as string;
  }

  return NextResponse.json({
    ok: true,
    me: auth.memberId,
    names,
    all: all.rows,
    month: month.rows,
  });
}

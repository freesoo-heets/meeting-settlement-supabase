import { NextResponse } from "next/server";
import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { getServerAdmin } from "../../../lib/server-admin";
import { fail, loadMember, loadPlayer, requireMemberId } from "../../../lib/gameServer";

/*
 * 카맨틀 API — 매일 새 정답 단어 하나, 추측 단어와의 의미 가까움(순위)을 알려 준다.
 *  · 정답 목록과 단어 벡터는 서버에만 있다 (화면에는 추측한 단어의 점수만 나간다)
 *  · 정답은 한국 시간 날짜로 정해진다. 포기하면 오늘 정답을 알려 준다.
 */

export const dynamic = "force-dynamic";

const DIM = 300;
const START_DAY = Date.UTC(2026, 11, 15); // 1번 문제: 2026-12-15 (KST)
const SHOW_RANK = 1000;
const MAX_HINTS = 10;
const REWARD = 200; // 오늘의 첫 문제 정답
const REWARD_RETRY = 100; // 이어하기(티켓 1장) 정답
const MIN_HINT_RANK = 11; // 힌트는 10위보다 먼 단어만 준다
const HINT_COST = 10; // 힌트 1번당 점수 (봇이 차감)
const TICKET_PRICE = 50; // 티켓이 없으면 자동 구매되는 값 (봇과 같게)
const COLUMNS = "id,status,reject_reason,guesses,tries,hints,hints_paid,reward,day_no,round,answer_word,updated_at";

type Guess = { word: string; sim: number; rank: number | null; hint?: boolean; correct?: boolean };
type Play = { id: string; status: string; reject_reason: string | null; guesses: Guess[]; tries: number; hints: number; hints_paid: number; reward: number; day_no: number; round: number; answer_word: string | null };

type Data = { words: string[]; index: Map<string, number>; vec: Int8Array; answers: string[]; extras: string[] };
let cache: Data | null = null;

function load(): Data {
  if (cache) return cache;
  const dir = path.join(process.cwd(), "lib", "kamantle");
  const words = JSON.parse(fs.readFileSync(path.join(dir, "words.json"), "utf-8")) as string[];
  const answers = JSON.parse(fs.readFileSync(path.join(dir, "answers.json"), "utf-8")) as string[];
  const extras = JSON.parse(fs.readFileSync(path.join(dir, "extras.json"), "utf-8")) as string[];
  const buf = fs.readFileSync(path.join(dir, "vec.bin"));
  const vec = new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  const index = new Map<string, number>();
  words.forEach((w, i) => index.set(w, i));
  cache = { words, index, vec, answers, extras };
  return cache;
}

function todayNo() {
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  const day = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
  return Math.floor((day - START_DAY) / 86400000);
}

function sims(d: Data, target: number) {
  const n = d.words.length;
  const out = new Float32Array(n);
  const t = target * DIM;
  let tn = 0;
  for (let k = 0; k < DIM; k++) tn += d.vec[t + k] * d.vec[t + k];
  tn = Math.sqrt(tn);
  for (let i = 0; i < n; i++) {
    const o = i * DIM;
    let dot = 0;
    let nn = 0;
    for (let k = 0; k < DIM; k++) {
      const a = d.vec[o + k];
      dot += a * d.vec[t + k];
      nn += a * a;
    }
    out[i] = dot / ((Math.sqrt(nn) || 1) * tn);
  }
  return out;
}

// 기본 단어에 없는 말: 저장소(kamantle, 비공개)의 조각 파일에서 그 단어의 벡터만 찾는다.
//  조각 = [단어목록 길이 4바이트][단어목록(줄바꿈)][단어수 x 300 int8], 번호 = md5(단어) % 1024
const SHARDS = 1024;
const SHARD_CACHE = 40;
type Shard = { index: Map<string, number>; vec: Int8Array };
const shardCache = new Map<number, Shard>();

async function moreVector(admin: ReturnType<typeof getServerAdmin>, word: string): Promise<Int8Array | null> {
  const no = createHash("md5").update(word, "utf8").digest().readUInt32BE(0) % SHARDS;
  let shard = shardCache.get(no);
  if (!shard) {
    const { data, error } = await admin.storage.from("kamantle").download(`v1/${no}.bin`);
    if (error || !data) throw new Error("단어 사전을 읽지 못했어요. 잠시 뒤 다시 해 주세요.");
    const buf = Buffer.from(await data.arrayBuffer());
    const headLen = buf.readUInt32LE(0);
    const words = buf.toString("utf8", 4, 4 + headLen).split("\n");
    const vec = new Int8Array(buf.buffer, buf.byteOffset + 4 + headLen, words.length * DIM);
    shard = { index: new Map(words.map((w, i) => [w, i])), vec };
    shardCache.set(no, shard);
    if (shardCache.size > SHARD_CACHE) shardCache.delete(shardCache.keys().next().value as number);
  }
  const i = shard.index.get(word);
  return i === undefined ? null : shard.vec.subarray(i * DIM, (i + 1) * DIM);
}

// 그 벡터와 정답의 가까움
function simVector(d: Data, v: Int8Array, target: number) {
  let dot = 0;
  let a2 = 0;
  let b2 = 0;
  for (let k = 0; k < DIM; k++) {
    const b = d.vec[target * DIM + k];
    dot += v[k] * b;
    a2 += v[k] * v[k];
    b2 += b * b;
  }
  return dot / ((Math.sqrt(a2) || 1) * (Math.sqrt(b2) || 1));
}

export async function POST(request: Request) {
  const admin = getServerAdmin();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const auth = await requireMemberId(request, admin);
  if ("error" in auth) return fail(auth.error, auth.status);
  const memberId = auth.memberId;

  const d = load();
  const no = todayNo();
  if (no < 0) return fail("카맨틀은 아직 시작 전이에요.");
  const daily = d.answers[no % d.answers.length];
  // 1번 문제는 모두 같은 정답, 이어하기는 사람마다 따로 정한 정답
  const answerOf = (play: Play | null) => (play && play.round > 1 && play.answer_word ? play.answer_word : daily);
  const action = String(body.action ?? "");

  const readPlay = async (): Promise<{ error?: string; play: Play | null }> => {
    const { data, error } = await admin.from("kamantle_plays").select(COLUMNS).eq("member_id", memberId).eq("day_no", no).neq("status", "rejected").order("round", { ascending: false }).limit(1).maybeSingle();
    if (error) return { error: /kamantle_plays/.test(error.message) ? "카맨틀 준비 중이에요. (운영진: SQL 실행 필요)" : error.message, play: null };
    return { play: (data ?? null) as Play | null };
  };
  const view = (play: Play | null, extra?: Record<string, unknown>) =>
    NextResponse.json({
      ok: true,
      no: no + 1,
      maxHints: MAX_HINTS,
      hintCost: HINT_COST,
      reward: REWARD,
      retryReward: REWARD_RETRY,
      play: play && {
        round: play.round,
        status: play.status,
        guesses: play.guesses,
        hints: play.hints,
        tries: play.tries,
        reward: play.reward,
        answer: play.status === "won" || play.status === "lost" ? answerOf(play) : undefined,
      },
      ...extra,
    });

  // 👥 오늘의 도전자 · 정답자 (단어는 보여 주지 않는다)
  if (action === "board") {
    const { data } = await admin.from("kamantle_plays").select("member_id,name,status,tries,hints,round,finished_at").eq("day_no", no).in("status", ["playing", "won", "lost"]).order("round", { ascending: true });
    const rows = data ?? [];
    const ids = [...new Set(rows.map((r) => r.member_id as string))];
    const total = new Map<string, number>();
    if (ids.length) {
      const { data: wins } = await admin.from("kamantle_plays").select("member_id").eq("status", "won").in("member_id", ids).limit(10000);
      for (const w of wins ?? []) total.set(w.member_id as string, (total.get(w.member_id as string) ?? 0) + 1);
    }
    const players = ids.map((id) => {
      const mine = rows.filter((r) => r.member_id === id);
      const first = mine[0];
      return {
        name: first.name,
        status: first.status,
        tries: first.tries,
        hints: first.hints,
        at: first.finished_at,
        solved: mine.filter((r) => r.status === "won").length,
        total: total.get(id) ?? 0,
        me: id === memberId,
      };
    });
    players.sort((a, b) => b.solved - a.solved || String(a.at ?? "9").localeCompare(String(b.at ?? "9")));
    return NextResponse.json({ ok: true, no: no + 1, players });
  }

  // 첫 문제를 맞힌 사람만: 다음 문제 (티켓 1장 · 정답 100점) — 티켓은 봇이 차감한다
  if (action === "next") {
    const cur = await readPlay();
    if (cur.error) return fail(cur.error);
    const last = cur.play;
    if (!last) return fail("먼저 오늘의 문제에 참가해 주세요.");
    if (last.status === "playing" || last.status === "escrow") return view(last);
    const { data: first } = await admin.from("kamantle_plays").select("status").eq("member_id", memberId).eq("day_no", no).eq("round", 1).eq("status", "won").maybeSingle();
    if (!first) return fail("오늘의 첫 문제를 맞힌 뒤에 이어할 수 있어요.");
    const player = await loadPlayer(admin, memberId);
    if ("error" in player) return fail(player.error, player.status);
    const { data: seen } = await admin.from("kamantle_plays").select("answer_word").eq("member_id", memberId).not("answer_word", "is", null).limit(5000);
    const used = new Set((seen ?? []).map((r) => r.answer_word as string));
    const fresh = d.extras.filter((w) => !used.has(w) && w !== daily);
    const pool = fresh.length ? fresh : d.extras;
    if (player.tickets < 1 && player.exp < TICKET_PRICE) {
      return fail(`티켓이 없고, 자동 구매할 ${TICKET_PRICE}점도 부족합니다. (지금 ${player.exp.toLocaleString("ko-KR")}점)`);
    }
    // 기본값 escrow → 봇이 티켓 1장을 차감하고 playing 으로 바꾼다 (정답이면 REWARD_RETRY 지급)
    const { error } = await admin.from("kamantle_plays").insert({
      member_id: memberId,
      name: player.name,
      uid: player.uid,
      day_no: no,
      round: last.round + 1,
      answer_word: pool[Math.floor(Math.random() * pool.length)],
    });
    if (error && !/duplicate/i.test(error.message)) return fail(`다음 문제를 만들지 못했습니다: ${error.message}`);
    const again = await readPlay();
    return view(again.play);
  }

  if (action === "state") {
    const cur = await readPlay();
    if (cur.error) return fail(cur.error);
    if (cur.play) {
      let why: string | null = null;
      if (cur.play.status === "won" || cur.play.status === "lost") {
        const { data: rj } = await admin.from("kamantle_plays").select("reject_reason").eq("member_id", memberId).eq("day_no", no).eq("status", "rejected").gt("round", cur.play.round).order("created_at", { ascending: false }).limit(1);
        why = rj?.[0]?.reject_reason ?? null;
      }
      return view(cur.play, { rejected: why });
    }
    // 오늘 참가가 거절됐으면 이유를 보여 준다
    const { data: rej } = await admin.from("kamantle_plays").select("reject_reason").eq("member_id", memberId).eq("day_no", no).eq("status", "rejected").order("created_at", { ascending: false }).limit(1);
    return view(null, { rejected: rej?.[0]?.reject_reason ?? null });
  }

  if (action === "start") {
    const cur = await readPlay();
    if (cur.error) return fail(cur.error);
    if (cur.play) return view(cur.play);
    const player = await loadPlayer(admin, memberId);
    if ("error" in player) return fail(player.error, player.status);
    if (player.tickets < 1 && player.exp < TICKET_PRICE) {
      return fail(`티켓이 없고, 자동 구매할 ${TICKET_PRICE}점도 부족합니다. (지금 ${player.exp.toLocaleString("ko-KR")}점)`);
    }
    const { error } = await admin.from("kamantle_plays").insert({ member_id: memberId, name: player.name, uid: player.uid, day_no: no });
    if (error) return fail(`참가하지 못했습니다: ${error.message}`);
    const again = await readPlay();
    return view(again.play);
  }

  // 이하: 참가해 진행 중(playing)일 때만
  const cur = await readPlay();
  if (cur.error) return fail(cur.error);
  const play = cur.play;
  if (!play || play.status !== "playing") return fail("먼저 참가해 주세요. (티켓 1장)");

  const save = async (patch: Record<string, unknown>) => {
    const { error } = await admin.from("kamantle_plays").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", play.id).eq("status", "playing");
    return error ? fail(`저장하지 못했습니다: ${error.message}`, 500) : null;
  };

  if (action === "giveup") {
    const bad = await save({ status: "lost", finished_at: new Date().toISOString() });
    if (bad) return bad;
    const after = await readPlay();
    return view(after.play);
  }

  const target = d.index.get(answerOf(play))!;
  const s = sims(d, target);

  if (action === "guess") {
    const word = String(body.word ?? "").trim();
    if (!/^[가-힣]{1,15}$/.test(word)) return fail("한글 단어 하나만 입력해 주세요.");
    const gi = d.index.get(word);
    let more: Int8Array | null = null;
    if (gi === undefined) {
      try {
        more = await moreVector(admin, word);
      } catch (e) {
        return fail((e as Error).message, 500);
      }
      if (!more) return fail("사전에 없는 단어예요.");
    }
    if (play.guesses.some((g) => g.word === word)) return fail("이미 입력한 단어예요.");
    let guess: Guess;
    if (gi === target) {
      guess = { word, sim: 100, rank: 1, correct: true };
    } else {
      const sim = gi !== undefined ? s[gi] : simVector(d, more!, target);
      let better = 0;
      for (let i = 0; i < s.length; i++) if (s[i] > sim && i !== target) better++;
      const rank = better + 2;
      guess = { word, sim: Math.round(sim * 10000) / 100, rank: rank <= SHOW_RANK ? rank : null };
    }
    const patch: Record<string, unknown> = { guesses: [...play.guesses, guess], tries: play.tries + 1 };
    if (guess.correct) Object.assign(patch, { status: "won", reward: play.round === 1 ? REWARD : REWARD_RETRY, finished_at: new Date().toISOString() });
    const bad = await save(patch);
    if (bad) return bad;
    const after = await readPlay();
    return view(after.play);
  }

  if (action === "hint") {
    if (play.hints >= MAX_HINTS) return fail(`힌트는 ${MAX_HINTS}개까지만 쓸 수 있어요.`);
    const player = await loadPlayer(admin, memberId);
    if ("error" in player) return fail(player.error, player.status);
    const unpaid = Math.max(0, play.hints - play.hints_paid); // 봇이 아직 빼지 않은 힌트
    if (player.exp - unpaid * HINT_COST < HINT_COST) return fail(`점수가 부족해요. 힌트 1번에 ${HINT_COST}점이 필요해요.`);
    const ranks = play.guesses.map((g) => g.rank).filter((r): r is number => r !== null);
    const best = ranks.length ? Math.min(...ranks) : null;
    const want = best !== null ? Math.max(MIN_HINT_RANK, Math.floor(best / 2)) : 300;
    const order = Array.from(s.keys()).filter((i) => i !== target).sort((a, b) => s[b] - s[a]);
    // order[0] 이 2위다. 원하는 순위부터 아직 안 나온 단어를 찾는다 (10위 안쪽은 절대 주지 않는다)
    let k = Math.min(order.length - 1, want - 2);
    while (k < order.length && play.guesses.some((g) => g.word === d.words[order[k]])) k++;
    if (k >= order.length) return fail("더 줄 힌트가 없어요.");
    const pick = order[k];
    const rank = k + 2;
    const guess: Guess = { word: d.words[pick], sim: Math.round(s[pick] * 10000) / 100, rank: rank <= SHOW_RANK ? rank : null, hint: true };
    const bad = await save({ guesses: [...play.guesses, guess], hints: play.hints + 1 });
    if (bad) return bad;
    const after = await readPlay();
    return view(after.play);
  }

  return fail("알 수 없는 요청입니다.");
}


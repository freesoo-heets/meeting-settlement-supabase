import { NextResponse } from "next/server";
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
const REWARD = 100;
const HINT_COST = 5; // 힌트 1번당 점수 (봇이 차감)
const TICKET_PRICE = 50; // 티켓이 없으면 자동 구매되는 값 (봇과 같게)
const COLUMNS = "id,status,reject_reason,guesses,tries,hints,hints_paid,reward,day_no,updated_at";

type Guess = { word: string; sim: number; rank: number | null; hint?: boolean; correct?: boolean };
type Play = { id: string; status: string; reject_reason: string | null; guesses: Guess[]; tries: number; hints: number; hints_paid: number; reward: number; day_no: number };

type Data = { words: string[]; index: Map<string, number>; vec: Int8Array; answers: string[] };
let cache: Data | null = null;

function load(): Data {
  if (cache) return cache;
  const dir = path.join(process.cwd(), "lib", "kamantle");
  const words = JSON.parse(fs.readFileSync(path.join(dir, "words.json"), "utf-8")) as string[];
  const answers = JSON.parse(fs.readFileSync(path.join(dir, "answers.json"), "utf-8")) as string[];
  const buf = fs.readFileSync(path.join(dir, "vec.bin"));
  const vec = new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  const index = new Map<string, number>();
  words.forEach((w, i) => index.set(w, i));
  cache = { words, index, vec, answers };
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

export async function POST(request: Request) {
  const admin = getServerAdmin();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const auth = await requireMemberId(request, admin);
  if ("error" in auth) return fail(auth.error, auth.status);
  const memberId = auth.memberId;

  const d = load();
  const no = todayNo();
  if (no < 0) return fail("카맨틀은 아직 시작 전이에요.");
  const answer = d.answers[no % d.answers.length];
  const target = d.index.get(answer)!;
  const action = String(body.action ?? "");

  const readPlay = async (): Promise<{ error?: string; play: Play | null }> => {
    const { data, error } = await admin.from("kamantle_plays").select(COLUMNS).eq("member_id", memberId).eq("day_no", no).neq("status", "rejected").maybeSingle();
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
      play: play && {
        status: play.status,
        guesses: play.guesses,
        hints: play.hints,
        tries: play.tries,
        reward: play.reward,
        answer: play.status === "won" || play.status === "lost" ? answer : undefined,
      },
      ...extra,
    });

  // 👥 오늘의 도전자 · 정답자 · 채팅 (단어는 보여 주지 않는다)
  if (action === "board") {
    const after = Number(body.after) || 0;
    const [players, chat] = await Promise.all([
      admin.from("kamantle_plays").select("member_id,name,status,tries,hints,finished_at,created_at").eq("day_no", no).in("status", ["playing", "won", "lost"]).order("finished_at", { ascending: true, nullsFirst: false }),
      admin.from("kamantle_chat").select("id,member_id,name,text,created_at").eq("day_no", no).gt("id", after).order("id", { ascending: false }).limit(60),
    ]);
    return NextResponse.json({
      ok: true,
      no: no + 1,
      players: (players.data ?? []).map((p) => ({ name: p.name, status: p.status, tries: p.tries, hints: p.hints, at: p.finished_at, me: p.member_id === memberId })),
      chat: (chat.data ?? []).reverse().map((c) => ({ id: c.id, name: c.name, text: c.text, me: c.member_id === memberId })),
    });
  }

  if (action === "chat") {
    const text = String(body.text ?? "").trim().slice(0, 80);
    if (!text) return fail("채팅 내용을 입력해 주세요.");
    const member = await loadMember(admin, memberId);
    if ("error" in member) return fail(member.error, member.status);
    const { data: last } = await admin.from("kamantle_chat").select("created_at").eq("member_id", memberId).order("id", { ascending: false }).limit(1);
    if (last?.[0] && Date.now() - new Date(last[0].created_at as string).getTime() < 700) return fail("조금 천천히 보내 주세요.");
    // 정답이 들어간 말은 가려서 저장한다 (아직 못 맞힌 사람이 보지 않게)
    const safe = text.replace(/\s+/g, "").includes(answer) ? "🙊 (정답이 들어간 말은 가렸어요)" : text;
    const { error } = await admin.from("kamantle_chat").insert({ day_no: no, member_id: memberId, name: member.name, text: safe });
    return error ? fail(`채팅을 저장하지 못했어요: ${error.message}`) : NextResponse.json({ ok: true });
  }

  if (action === "state") {
    const cur = await readPlay();
    if (cur.error) return fail(cur.error);
    if (cur.play) return view(cur.play);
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

  const s = sims(d, target);

  if (action === "guess") {
    const word = String(body.word ?? "").trim();
    if (!/^[가-힣]{1,8}$/.test(word)) return fail("한글 단어 하나만 입력해 주세요.");
    const gi = d.index.get(word);
    if (gi === undefined) return fail("사전에 없는 단어예요. (명사만 가능)");
    if (play.guesses.some((g) => g.word === word)) return fail("이미 입력한 단어예요.");
    let guess: Guess;
    if (gi === target) {
      guess = { word, sim: 100, rank: 1, correct: true };
    } else {
      const sim = s[gi];
      let better = 0;
      for (let i = 0; i < s.length; i++) if (s[i] > sim && i !== target) better++;
      const rank = better + 2;
      guess = { word, sim: Math.round(sim * 10000) / 100, rank: rank <= SHOW_RANK ? rank : null };
    }
    const patch: Record<string, unknown> = { guesses: [...play.guesses, guess], tries: play.tries + 1 };
    if (guess.correct) Object.assign(patch, { status: "won", reward: REWARD, finished_at: new Date().toISOString() });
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
    const want = best !== null && best > 1 ? Math.max(2, Math.floor(best / 2)) : 300;
    const order = Array.from(s.keys()).filter((i) => i !== target).sort((a, b) => s[b] - s[a]);
    let pick = order[Math.min(order.length - 1, want - 2)];
    for (let k = want - 2; k < order.length && play.guesses.some((g) => g.word === d.words[pick]); k++) pick = order[k + 1] ?? pick;
    if (play.guesses.some((g) => g.word === d.words[pick])) return fail("더 줄 힌트가 없어요.");
    const guess: Guess = { word: d.words[pick], sim: Math.round(s[pick] * 10000) / 100, rank: want, hint: true };
    const bad = await save({ guesses: [...play.guesses, guess], hints: play.hints + 1 });
    if (bad) return bad;
    const after = await readPlay();
    return view(after.play);
  }

  return fail("알 수 없는 요청입니다.");
}


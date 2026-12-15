import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { getServerAdmin } from "../../../lib/server-admin";
import { fail, requireMemberId } from "../../../lib/gameServer";

/*
 * 카맨틀 API — 매일 새 정답 단어 하나, 추측 단어와의 의미 가까움(순위)을 알려 준다.
 *  · 정답 목록과 단어 벡터는 서버에만 있다 (화면에는 추측한 단어의 점수만 나간다)
 *  · 정답은 한국 시간 날짜로 정해진다. 포기하면 오늘 정답을 알려 준다.
 */

export const dynamic = "force-dynamic";

const DIM = 300;
const START_DAY = Date.UTC(2026, 11, 16); // 1번 문제: 2026-12-16 (KST)
const SHOW_RANK = 1000;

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

  const d = load();
  const no = todayNo();
  if (no < 0) return fail("카맨틀은 12월 16일부터 시작해요.");
  const answer = d.answers[no % d.answers.length];
  const target = d.index.get(answer)!;
  const action = String(body.action ?? "");

  if (action === "info") return NextResponse.json({ ok: true, no: no + 1 });

  if (action === "giveup") return NextResponse.json({ ok: true, no: no + 1, answer });

  const s = sims(d, target);

  if (action === "guess") {
    const word = String(body.word ?? "").trim();
    if (!/^[가-힣]{1,8}$/.test(word)) return fail("한글 단어 하나만 입력해 주세요.");
    const gi = d.index.get(word);
    if (gi === undefined) return fail("사전에 없는 단어예요. (명사만 가능)");
    const sim = s[gi];
    if (gi === target) return NextResponse.json({ ok: true, no: no + 1, word, correct: true, sim: 100, rank: 1 });
    let better = 0;
    for (let i = 0; i < s.length; i++) if (s[i] > sim && i !== target) better++;
    const rank = better + 2; // 정답이 1위
    return NextResponse.json({
      ok: true,
      no: no + 1,
      word,
      correct: false,
      sim: Math.round(sim * 10000) / 100,
      rank: rank <= SHOW_RANK ? rank : null,
    });
  }

  if (action === "hint") {
    const best = Number(body.bestRank);
    const want = Number.isFinite(best) && best > 1 ? Math.max(2, Math.floor(best / 2)) : 300;
    const order = Array.from(s.keys()).filter((i) => i !== target).sort((a, b) => s[b] - s[a]);
    const pick = order[Math.min(order.length - 1, want - 2)];
    return NextResponse.json({ ok: true, no: no + 1, word: d.words[pick], sim: Math.round(s[pick] * 10000) / 100, rank: want });
  }

  return fail("알 수 없는 요청입니다.");
}

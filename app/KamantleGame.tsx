"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";

// 🔤 카맨틀 — 매일 바뀌는 정답 단어를 의미가 가까운 순서로 추리하는 게임 (점수·티켓 없음)

type Guess = { word: string; sim: number; rank: number | null; correct?: boolean; hint?: boolean };
type Saved = { no: number; guesses: Guess[]; answer?: string };

type Props = { onClose: () => void; onBack?: () => void };

async function call(body: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "로그인이 필요합니다." } as const;
  const response = await fetch("/api/kamantle", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return (await response.json().catch(() => ({ ok: false, error: "응답 오류" }))) as {
    ok: boolean;
    error?: string;
    no?: number;
    word?: string;
    sim?: number;
    rank?: number | null;
    correct?: boolean;
    answer?: string;
  };
}

const KEY = "kamantle-save";

export default function KamantleGame({ onClose, onBack }: Props) {
  const [no, setNo] = useState<number | null>(null);
  const [guesses, setGuesses] = useState<Guess[]>([]);
  const [answer, setAnswer] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    call({ action: "info" }).then((res) => {
      if (!alive) return;
      if (!res.ok || !res.no) {
        setError(res.error ?? "불러오지 못했어요.");
        return;
      }
      setNo(res.no);
      try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
        if (saved && saved.no === res.no) {
          setGuesses(saved.guesses);
          setAnswer(saved.answer ?? null);
        }
      } catch {
        /* 저장값이 깨졌으면 새로 시작 */
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (no === null) return;
    localStorage.setItem(KEY, JSON.stringify({ no, guesses, answer: answer ?? undefined } satisfies Saved));
  }, [no, guesses, answer]);

  const solved = guesses.some((g) => g.correct);
  const done = solved || answer !== null;
  const sorted = useMemo(() => [...guesses].sort((a, b) => b.sim - a.sim), [guesses]);
  const last = guesses[guesses.length - 1];
  const bestRank = useMemo(() => {
    const ranks = guesses.map((g) => g.rank).filter((r): r is number => r !== null);
    return ranks.length ? Math.min(...ranks) : null;
  }, [guesses]);

  const submit = async () => {
    const word = text.trim();
    if (!word || busy || done) return;
    if (guesses.some((g) => g.word === word)) {
      setError("이미 입력한 단어예요.");
      return;
    }
    setBusy(true);
    setError("");
    const res = await call({ action: "guess", word });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? "실패했어요.");
      return;
    }
    setGuesses((list) => [...list, { word: res.word ?? word, sim: res.sim ?? 0, rank: res.rank ?? null, correct: res.correct }]);
    setText("");
  };

  const hint = async () => {
    if (busy || done) return;
    setBusy(true);
    setError("");
    const res = await call({ action: "hint", bestRank });
    setBusy(false);
    if (!res.ok || !res.word) {
      setError(res.error ?? "힌트를 못 가져왔어요.");
      return;
    }
    if (guesses.some((g) => g.word === res.word)) return;
    setGuesses((list) => [...list, { word: res.word!, sim: res.sim ?? 0, rank: res.rank ?? null, hint: true }]);
  };

  const giveUp = async () => {
    if (busy || done || !window.confirm("정답을 보고 오늘은 끝낼까요?")) return;
    setBusy(true);
    const res = await call({ action: "giveup" });
    setBusy(false);
    if (res.ok && res.answer) setAnswer(res.answer);
    else setError(res.error ?? "실패했어요.");
  };



  const top = Math.max(0, ...guesses.map((g) => g.sim));
  const tries = guesses.filter((g) => !g.hint).length;
  const barColor = (g: Guess) => (g.correct ? "#22c55e" : g.rank ? (g.rank <= 10 ? "#ef4444" : g.rank <= 100 ? "#f59e0b" : "#3b82f6") : "#94a3b8");

  const row = (g: Guess, n: number | null, key: string, mark?: boolean) => (
    <div key={key} className={`nmRow ${g.correct ? "win" : ""} ${mark ? "last" : ""}`}>
      <i>{n ?? ""}</i>
      <b>{g.hint ? "💡 " : ""}{g.word}</b>
      <span>{g.correct ? "100.00" : g.sim.toFixed(2)}</span>
      <em>{g.correct ? "정답!" : g.rank ? `${g.rank}위` : "1000위 밖"}</em>
      <u style={{ width: `${Math.max(2, Math.min(100, g.correct ? 100 : g.sim))}%`, background: barColor(g) }} />
    </div>
  );

  return (
    <div className="meetingModalBackdrop gameBackdrop nm" role="presentation">
      <section className="meetingModal catchModal gameModal nmBox" role="dialog" aria-modal="true">
        <div className="nmTop">
          {onBack ? <button className="nmGhost" onClick={onBack}>← 게임</button> : <span />}
          <button className="nmGhost" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="nmHead">
          <h2>카맨틀</h2>
          <p>단어 추측 게임</p>
        </div>
        <div className="nmIntro">
          <b>오늘의 정답 단어를 맞혀보세요!</b>
          <span>단어를 입력하면 정답과 얼마나 비슷한지 알려드려요. 유사도를 참고해 매일 바뀌는 정답을 찾아보세요! 정답은 매일 밤 12시에 바뀌어요.</span>
        </div>
        <div className="nmStats">
          <div><span>최고 유사도</span><b>{guesses.length ? top.toFixed(2) : "-"}</b></div>
          <div><span>시도 횟수</span><b>{tries}</b></div>
          <div><span>번째 단어</span><b>{no ?? "-"}</b></div>
        </div>
        {error && <p className="nmError">{error}</p>}
        {answer !== null && <p className="nmNote">오늘의 정답은 <b>{answer}</b> 였어요. 내일 다시 도전!</p>}
        {solved && <p className="nmNote">🎉 정답! {tries}번 만에 맞혔어요.</p>}
        {!done && (
          <>
            <div className="nmInput">
              <input
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) void submit();
                }}
                placeholder="단어 입력 후 엔터"
                disabled={busy || no === null}
              />
              <button onClick={() => void submit()} disabled={busy || no === null}>입력</button>
            </div>
            <div className="nmBtns">
              <button onClick={() => void hint()} disabled={busy || no === null}>💡 힌트</button>
              <button onClick={() => void giveUp()} disabled={busy || no === null}>🏳️ 포기하기</button>
            </div>
          </>
        )}
        <div className="nmTable">
          <div className="nmTh"><i>#</i><b>단어</b><span>유사도</span><em>순위</em></div>
          {guesses.length === 0 && <p className="nmEmpty">아무 단어나 입력해보세요 ✍️</p>}
          {last && row(last, guesses.length, "last", true)}
          {sorted.length > 0 && <hr />}
          {sorted.map((g) => row(g, guesses.indexOf(g) + 1, g.word))}
        </div>
        <style>{`
          .nmBox { --bg:#fff; --fg:#09090b; --mut:#71717a; --card:#f4f4f5; --bd:#e4e4e7; --br:#2563eb; background:var(--bg); color:var(--fg); max-width:520px; width:100%; padding:14px 16px 22px; border-radius:12px; overflow-y:auto; max-height:100%; font-family:inherit; }
          @media (prefers-color-scheme: dark) { .nmBox { --bg:#121214; --fg:#d9d9de; --mut:#a1a1aa; --card:#27272a; --bd:#27272a; --br:#3b82f6; } }
          .nmTop { display:flex; justify-content:space-between; }
          .nmGhost { background:none; border:0; color:var(--mut); font-size:14px; cursor:pointer; padding:4px; }
          .nmHead { text-align:center; margin:2px 0 10px; }
          .nmHead h2 { margin:0; font-size:28px; font-weight:800; letter-spacing:-.5px; color:var(--br); }
          .nmHead p { margin:2px 0 0; color:var(--mut); font-size:13px; }
          .nmIntro { background:var(--card); border-radius:8px; padding:10px 12px; display:grid; gap:4px; font-size:13px; margin-bottom:10px; }
          .nmIntro span { color:var(--mut); }
          .nmStats { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:10px; }
          .nmStats div { border:1px solid var(--bd); border-radius:8px; padding:8px; text-align:center; display:grid; gap:2px; }
          .nmStats span { font-size:11px; color:var(--mut); }
          .nmStats b { font-size:18px; }
          .nmInput { display:flex; gap:6px; }
          .nmInput input { flex:1; min-width:0; height:42px; border:1px solid var(--bd); border-radius:8px; padding:0 12px; font-size:16px; background:var(--bg); color:var(--fg); }
          .nmInput input:focus { outline:2px solid var(--br); border-color:transparent; }
          .nmInput button { height:42px; padding:0 16px; border:0; border-radius:8px; background:var(--br); color:#fff; font-weight:700; cursor:pointer; }
          .nmBtns { display:flex; gap:6px; margin:8px 0 12px; }
          .nmBtns button { flex:1; height:36px; border:1px solid var(--bd); background:var(--bg); color:var(--fg); border-radius:8px; cursor:pointer; font-size:13px; }
          .nmError { color:#ef4444; margin:6px 0; font-size:13px; }
          .nmNote { margin:6px 0 10px; padding:10px; border-radius:8px; background:var(--card); font-size:14px; }
          .nmTable { display:grid; gap:4px; }
          .nmTh, .nmRow { display:grid; grid-template-columns:32px 1fr 64px 76px; gap:6px; align-items:center; padding:7px 8px; font-size:14px; }
          .nmTh { color:var(--mut); font-size:12px; border-bottom:1px solid var(--bd); }
          .nmTh span, .nmTh em, .nmRow span, .nmRow em { text-align:right; font-style:normal; }
          .nmRow { position:relative; border-radius:6px; overflow:hidden; background:var(--card); }
          .nmRow > * { position:relative; z-index:1; }
          .nmRow i { font-style:normal; color:var(--mut); font-size:12px; }
          .nmRow u { position:absolute !important; z-index:0 !important; left:0; bottom:0; height:3px; border-radius:2px; }
          .nmRow.last { outline:2px solid var(--br); }
          .nmRow.win { background:rgba(34,197,94,.22); }
          .nmEmpty { text-align:center; color:var(--mut); padding:18px 0; margin:0; }
          .nmTable hr { border:0; border-top:1px solid var(--bd); width:100%; margin:4px 0; }
        `}</style>
      </section>
    </div>
  );
}

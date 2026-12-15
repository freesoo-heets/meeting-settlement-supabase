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



  const tries = guesses.filter((g) => !g.hint).length;
  const best = useMemo(() => {
    let b: Guess | null = null;
    for (const g of guesses) if (g.rank !== null && (b === null || g.rank < (b.rank as number))) b = g;
    return b;
  }, [guesses]);
  const pos = (rank: number) => Math.max(0, Math.min(100, (1 - Math.log(rank) / Math.log(1000)) * 100));
  const today = new Date().toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "long", timeZone: "Asia/Seoul" });
  const rankClass = (g: Guess) => (g.correct || (g.rank !== null && g.rank <= 300) ? "hot" : "");

  const row = (g: Guess, n: number | null, key: string, mark?: boolean) => (
    <div key={key} className={`kmRow ${g.correct ? "win" : ""} ${mark ? "last" : ""}`}>
      <i>{g.hint ? "💡" : n ?? ""}</i>
      <b>{g.word}</b>
      <em className={rankClass(g)}>{g.correct ? "정답!" : g.rank ? `${g.rank}위` : "순위 밖"}</em>
      <span className={rankClass(g)}>{g.correct ? "100.00" : g.sim.toFixed(2)}</span>
    </div>
  );

  return (
    <div className="meetingModalBackdrop gameBackdrop km" role="presentation">
      <section className="meetingModal catchModal gameModal kmBox" role="dialog" aria-modal="true">
        <div className="kmTop">
          {onBack ? <button onClick={onBack}>← 게임</button> : <span />}
          <button onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="kmDate">{today}{no ? ` · ${no}번째 단어` : ""}</div>
        <h2 className="kmTitle">{done ? (solved ? "정답입니다! 🎉" : "오늘의 정답") : "오늘의 정답은?"}</h2>
        {answer !== null && <p className="kmAnswer">정답은 <b>{answer}</b> 였어요. 내일 다시 도전!</p>}
        {solved && <p className="kmAnswer">{tries}번 만에 맞혔어요.</p>}
        <div className="kmInput">
          <span title="매일 밤 12시에 새 단어로 바뀌어요. 단어를 입력하면 정답과의 유사도·순위(1000위까지)를 알려줘요. 명사만 가능해요.">ⓘ</span>
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) void submit();
            }}
            placeholder={`${tries + 1}번째 단어`}
            disabled={busy || done || no === null}
            enterKeyHint="send"
          />
          <button onClick={() => void hint()} disabled={busy || done || no === null}>💡 힌트</button>
          <button onClick={() => void giveUp()} disabled={busy || done || no === null}>🏳️ 포기</button>
        </div>
        {error && <p className="kmError">{error}</p>}
        {last && (
          <div className="kmLast">
            {last.hint ? "💡 " : ""}{last.word}{" "}
            <b>{last.correct ? "정답!" : last.rank ? `${last.rank}위` : "순위 밖"}</b>{" "}
            <small>({last.correct ? "100.00" : last.sim.toFixed(2)})</small>
          </div>
        )}
        <div className="kmBarWrap">
          <div className="kmBar">
            <div className="kmFill" style={{ width: `${best ? pos(best.rank as number) : 0}%` }} />
            {[999, 300, 100, 50, 20].map((r) => (
              <i key={r} className="kmTick" style={{ left: `${pos(r)}%` }}><small>{r}위</small></i>
            ))}
            {best && <i className="kmPin" style={{ left: `${pos(best.rank as number)}%` }} />}
          </div>
          <span className="kmGoal">{solved ? "🎉" : "🎯"}</span>
        </div>
        <div className="kmTable">
          <div className="kmTh"><i>#</i><b>단어</b><em>순위</em><span>유사도</span></div>
          {sorted.map((g) => row(g, g.hint ? null : guesses.filter((x, k) => !x.hint && k <= guesses.indexOf(g)).length, g.word))}
          {guesses.length === 0 && <p className="kmEmpty">아무 단어나 입력해보세요 ✍️</p>}
        </div>
        <style>{`
          .kmBox { --bg:#fff; --fg:#111827; --mut:#6b7280; --bd:#e5e7eb; --blue:#2563eb; background:var(--bg); color:var(--fg); max-width:480px; width:100%; padding:12px 14px 24px; border-radius:12px; overflow-y:auto; max-height:100%; }
          @media (prefers-color-scheme: dark) { .kmBox { --bg:#15161a; --fg:#e5e7eb; --mut:#9ca3af; --bd:#2a2c33; --blue:#60a5fa; } }
          .kmTop { display:flex; justify-content:space-between; } .kmTop button { background:none; border:0; color:var(--mut); font-size:14px; cursor:pointer; padding:4px; }
          .kmDate { text-align:center; color:var(--mut); font-size:15px; margin-top:2px; }
          .kmTitle { text-align:center; margin:4px 0 14px; font-size:26px; font-weight:800; }
          .kmAnswer { text-align:center; margin:-6px 0 12px; }
          .kmInput { display:flex; align-items:center; gap:8px; border:1px solid #cbd5e1; border-radius:8px; padding:4px 10px; box-shadow:0 1px 2px rgba(0,0,0,.05); }
          .kmInput > span { color:var(--mut); cursor:help; }
          .kmInput input { flex:1; min-width:0; height:38px; border:0; border-right:1px solid var(--bd); background:transparent; color:var(--fg); font-size:16px; outline:none; padding:0 4px; }
          .kmInput button { background:none; border:0; color:var(--fg); font-size:14px; cursor:pointer; padding:4px 2px; white-space:nowrap; }
          .kmInput button:disabled { opacity:.4; }
          .kmError { color:#dc2626; font-size:13px; text-align:center; margin:8px 0 0; }
          .kmLast { text-align:center; margin:20px 0 8px; font-size:15px; } .kmLast b { color:var(--blue); } .kmLast small { color:var(--mut); }
          .kmBarWrap { display:flex; align-items:center; gap:6px; margin:6px 2px 34px; }
          .kmBar { position:relative; flex:1; height:8px; border-radius:4px; background:var(--bd); }
          .kmFill { position:absolute; left:0; top:0; bottom:0; background:var(--blue); border-radius:4px; transition:width .3s; }
          .kmTick { position:absolute; top:0; width:1px; height:8px; background:#fff8; font-style:normal; }
          .kmTick small { position:absolute; top:12px; left:-14px; width:28px; text-align:center; font-size:10px; color:var(--mut); }
          .kmPin { position:absolute; top:-9px; width:0; height:0; margin-left:-6px; border-left:6px solid transparent; border-right:6px solid transparent; border-top:9px solid var(--fg); }
          .kmGoal { font-size:16px; }
          .kmTh, .kmRow { display:grid; grid-template-columns:36px 1fr 76px 70px; align-items:center; padding:9px 4px; font-size:15px; text-align:center; }
          .kmTh { color:var(--mut); font-size:13px; border-bottom:1px solid var(--bd); }
          .kmRow { border-bottom:1px solid var(--bd); } .kmRow i { font-style:normal; color:var(--mut); font-size:13px; }
          .kmRow em { font-style:normal; } .kmRow em.hot, .kmRow span.hot { color:var(--blue); }
          .kmRow.last { background:rgba(37,99,235,.08); } .kmRow.win { background:rgba(34,197,94,.18); }
          .kmEmpty { text-align:center; color:var(--mut); padding:20px 0; margin:0; }
        `}</style>
      </section>
    </div>
  );
}

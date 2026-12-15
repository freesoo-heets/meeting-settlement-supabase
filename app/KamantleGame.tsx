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

  const row = (g: Guess, key: string, mark?: boolean) => (
    <div key={key} className={`kamRow ${g.correct ? "win" : ""} ${mark ? "last" : ""}`}>
      <b>{g.hint ? "💡 " : ""}{g.word}</b>
      <span>{g.sim.toFixed(2)}</span>
      <em>{g.correct ? "정답!" : g.rank ? `${g.rank}위` : "1000위 밖"}</em>
    </div>
  );

  return (
    <div className="meetingModalBackdrop gameBackdrop" role="presentation">
      <section className="meetingModal catchModal gameModal" role="dialog" aria-modal="true">
        <div className="meetingModalHeader">
          <div>
            <span>매일 새 단어 · 점수 없음</span>
            <h2>🔤 카맨틀 {no ? `#${no}` : ""}</h2>
          </div>
          {onBack ? <button className="smallButton ghost" onClick={onBack}>← 게임</button> : <span />}
          <button className="modalCloseButton" onClick={onClose}>×</button>
        </div>
        <div style={{ padding: "12px 14px", display: "grid", gap: 10 }}>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            오늘의 단어를 맞혀 보세요. 단어를 입력하면 정답과 얼마나 비슷한지(%)와 순위(1000위 안)를 알려 줘요. 명사만 입력할 수 있어요.
          </p>
          {error && <p style={{ color: "#c0392b", margin: 0 }}>{error}</p>}
          {answer !== null && <p style={{ margin: 0 }}>😢 오늘의 정답은 <b>{answer}</b> 였어요. 내일 다시 도전!</p>}
          {solved && <p style={{ margin: 0 }}>🎉 정답! {guesses.filter((g) => !g.hint).length}번 만에 맞혔어요.</p>}
          {!done && (
            <div style={{ display: "flex", gap: 6 }}>
              <input
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) void submit();
                }}
                placeholder="단어 입력"
                style={{ flex: 1, minWidth: 0 }}
                disabled={busy || no === null}
              />
              <button className="smallButton" onClick={() => void submit()} disabled={busy || no === null}>추측</button>
            </div>
          )}
          {!done && (
            <div style={{ display: "flex", gap: 6 }}>
              <button className="smallButton ghost" onClick={() => void hint()} disabled={busy || no === null}>💡 힌트</button>
              <button className="smallButton ghost" onClick={() => void giveUp()} disabled={busy || no === null}>🏳️ 포기</button>
            </div>
          )}
          <div className="kamList" style={{ display: "grid", gap: 4, maxHeight: "48vh", overflowY: "auto" }}>
            {last && row(last, "last", true)}
            {sorted.length > 0 && <hr style={{ width: "100%", opacity: 0.2 }} />}
            {sorted.map((g) => row(g, g.word))}
          </div>
        </div>
        <style>{`
          .kamRow { display: grid; grid-template-columns: 1fr 64px 80px; gap: 8px; padding: 6px 8px; border-radius: 8px; background: rgba(127,127,127,.1); align-items: center; }
          .kamRow span, .kamRow em { text-align: right; font-style: normal; }
          .kamRow.win { background: rgba(46,204,113,.25); }
          .kamRow.last { outline: 2px solid rgba(52,152,219,.6); }
        `}</style>
      </section>
    </div>
  );
}

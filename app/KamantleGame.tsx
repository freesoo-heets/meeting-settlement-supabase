"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";

// 🔤 카맨틀 — 매일 바뀌는 정답 단어를 의미가 가까운 순서로 추리 (참가 티켓 1장 · 정답 100점 · 힌트 10개)

type Guess = { word: string; sim: number; rank: number | null; correct?: boolean; hint?: boolean };
type Play = { status: string; guesses: Guess[]; hints: number; tries: number; reward: number; answer?: string };
type Player = { name: string; status: string; tries: number; hints: number; at: string | null; me: boolean };
type Chat = { id: number; name: string; text: string; me: boolean };
type Res = { players?: Player[]; chat?: Chat[]; hintCost?: number; ok: boolean; error?: string; no?: number; maxHints?: number; reward?: number; play?: Play | null; rejected?: string | null };

type Props = { onClose: () => void; onBack?: () => void };

async function call(body: Record<string, unknown>): Promise<Res> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "로그인이 필요합니다." };
  const response = await fetch("/api/kamantle", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return (await response.json().catch(() => ({ ok: false, error: "응답 오류" }))) as Res;
}

export default function KamantleGame({ onClose, onBack }: Props) {
  const [no, setNo] = useState<number | null>(null);
  const [maxHints, setMaxHints] = useState(10);
  const [reward, setReward] = useState(100);
  const [play, setPlay] = useState<Play | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hintCost, setHintCost] = useState(5);
  const [players, setPlayers] = useState<Player[]>([]);
  const [chat, setChat] = useState<Chat[]>([]);
  const [say, setSay] = useState("");

  // 👥 도전자 · 정답자 · 채팅은 3초마다 새로 읽는다
  const refreshBoard = useCallback(async () => {
    const res = await call({ action: "board" });
    if (!res.ok) return;
    setPlayers(res.players ?? []);
    setChat(res.chat ?? []);
  }, []);
  useEffect(() => {
    void refreshBoard();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshBoard();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [refreshBoard]);
  const chatBox = useRef<HTMLDivElement>(null);
  const lastChatId = chat.length ? chat[chat.length - 1].id : 0;
  useEffect(() => {
    if (chatBox.current) chatBox.current.scrollTop = chatBox.current.scrollHeight;
  }, [lastChatId]);
  const sendChat = async () => {
    const value = say.trim();
    if (!value) return;
    setSay("");
    const res = await call({ action: "chat", text: value });
    if (!res.ok) {
      setError(res.error ?? "채팅을 보내지 못했어요.");
      setSay(value);
      return;
    }
    await refreshBoard();
  };

  const apply = useCallback((res: Res) => {
    if (res.no) setNo(res.no);
    if (res.maxHints) setMaxHints(res.maxHints);
    if (res.hintCost) setHintCost(res.hintCost);
    if (res.reward) setReward(res.reward);
    setPlay(res.play ?? null);
    setRejected(res.rejected ?? null);
  }, []);

  useEffect(() => {
    let alive = true;
    call({ action: "state" }).then((res) => {
      if (!alive) return;
      if (!res.ok) setError(res.error ?? "불러오지 못했어요.");
      else apply(res);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [apply]);

  // 봇이 티켓을 차감하고 시작해 줄 때까지 기다린다
  const waiting = play?.status === "escrow";
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      call({ action: "state" }).then((res) => {
        if (res.ok) apply(res);
      });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [waiting, apply]);

  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    const res = await call(body);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? "실패했어요.");
      return false;
    }
    apply(res);
    return true;
  };

  const guesses = play?.guesses ?? [];
  const playing = play?.status === "playing";
  const solved = play?.status === "won";
  const lost = play?.status === "lost";
  const answer = play?.answer ?? null;
  const done = solved || lost;
  const hintsLeft = maxHints - (play?.hints ?? 0);
  const sorted = useMemo(() => [...guesses].sort((a, b) => b.sim - a.sim), [guesses]);
  const last = guesses[guesses.length - 1];

  const start = async () => {
    if (busy || !window.confirm("티켓 1장을 쓰고 오늘의 카맨틀에 참가할까요?\n(티켓이 없으면 50점으로 자동 구매돼요)")) return;
    await run({ action: "start" });
  };
  const submit = async () => {
    const word = text.trim();
    if (!word || busy || !playing) return;
    if (await run({ action: "guess", word })) setText("");
  };
  const hint = async () => {
    if (busy || !playing || hintsLeft <= 0) return;
    await run({ action: "hint" });
  };
  const giveUp = async () => {
    if (busy || !playing || !window.confirm("정답을 보고 오늘은 끝낼까요? (티켓은 돌려받지 못해요)")) return;
    await run({ action: "giveup" });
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
        {lost && answer && <p className="kmAnswer">정답은 <b>{answer}</b> 였어요. 내일 다시 도전!</p>}
        {solved && <p className="kmAnswer">{tries}번 만에 맞혔어요! 🎉 +{play?.reward ?? reward}점</p>}
        {loaded && !play && (
          <div className="kmStart">
            <p>하루 한 판 · 참가 🎫 티켓 1장 · 정답이면 💎 {reward}점 · 힌트 {maxHints}개까지(1번 {hintCost}점)</p>
            {rejected && <p className="kmError">{rejected}</p>}
            <button onClick={() => void start()} disabled={busy}>참가하기</button>
          </div>
        )}
        {waiting && <p className="kmWait">🎫 티켓을 확인하고 있어요… 잠시만요</p>}
        <div className="kmInput">
          <span title="매일 밤 12시에 새 단어로 바뀌어요. 단어를 입력하면 정답과의 유사도·순위(1000위까지)를 알려줘요. 명사만 가능해요.">ⓘ</span>
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) void submit();
            }}
            placeholder={`${tries + 1}번째 단어`}
            disabled={busy || !playing}
            enterKeyHint="send"
          />
          <button onClick={() => void hint()} disabled={busy || !playing || hintsLeft <= 0} title={`힌트 1번에 ${hintCost}점`}>💡 힌트 {hintsLeft} (−{hintCost}점)</button>
          <button onClick={() => void giveUp()} disabled={busy || !playing}>🏳️ 포기</button>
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
        <div className="kmPeople">
          <b>🏆 오늘의 정답자 {players.filter((p) => p.status === "won").length}명</b>
          {players.filter((p) => p.status === "won").map((p, k) => (
            <div key={`w${k}`} className={p.me ? "me" : ""}><span>{k + 1}. {p.name}</span><em>{p.tries}번 · 힌트 {p.hints}</em></div>
          ))}
          {players.some((p) => p.status !== "won") && (
            <p>
              {players.filter((p) => p.status !== "won").map((p) => `${p.name} ${p.status === "playing" ? `도전 중 ${p.tries}번` : "포기"}`).join(" · ")}
            </p>
          )}
        </div>
        <div className="kmChat">
          <b>💬 채팅</b>
          <div className="kmChatList" ref={chatBox}>
            {chat.length === 0 && <span>아직 대화가 없어요.</span>}
            {chat.map((c) => (
              <div key={c.id} className={c.me ? "me" : ""}><strong>{c.name}</strong> {c.text}</div>
            ))}
          </div>
          <div className="kmChatInput">
            <input
              value={say}
              maxLength={80}
              placeholder="채팅 입력 (정답은 가려져요)"
              onChange={(event) => setSay(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) void sendChat();
              }}
              enterKeyHint="send"
            />
            <button onClick={() => void sendChat()}>보내기</button>
          </div>
        </div>
        <style>{`
          .kmPeople, .kmChat { margin-top:18px; border-top:1px solid var(--bd); padding-top:12px; display:grid; gap:6px; font-size:14px; }
          .kmPeople div { display:flex; justify-content:space-between; } .kmPeople div.me { color:var(--blue); font-weight:700; }
          .kmPeople em { font-style:normal; color:var(--mut); font-size:13px; } .kmPeople p { margin:0; color:var(--mut); font-size:13px; }
          .kmChatList { max-height:180px; overflow-y:auto; display:grid; gap:4px; align-content:start; }
          .kmChatList span { color:var(--mut); font-size:13px; } .kmChatList strong { color:var(--mut); margin-right:4px; } .kmChatList .me strong { color:var(--blue); }
          .kmChatInput { display:flex; gap:6px; } .kmChatInput input { flex:1; min-width:0; height:38px; border:1px solid var(--bd); border-radius:8px; background:transparent; color:var(--fg); font-size:16px; padding:0 10px; }
          .kmChatInput button { border:0; border-radius:8px; background:var(--blue); color:#fff; font-weight:700; padding:0 14px; cursor:pointer; }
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
          .kmStart { text-align:center; margin:4px 0 14px; display:grid; gap:8px; } .kmStart button { height:44px; border:0; border-radius:8px; background:var(--blue); color:#fff; font-weight:700; font-size:16px; cursor:pointer; } .kmStart button:disabled { opacity:.5; }
          .kmWait { text-align:center; color:var(--mut); }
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



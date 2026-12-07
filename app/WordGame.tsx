"use client";
import { ColorModeButton } from "./ColorMode";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import WordDictAdmin from "./WordDictAdmin";
import {
  KEY_ROWS,
  MAX_TRIES,
  QWERTY,
  REWARDS,
  TICKET_PRICE,
  WORD_GAME_COLUMNS,
  WORD_GAME_LIVE_COLUMNS,
  WORD_LEN,
  composeWords,
  type Mark,
  type WordGameRow,
} from "../lib/wordGame";

type Props = {
  onClose: () => void;
  onBack: () => void;
  currentMemberId: string;
  myName: string;
  myPoints: number | null;
  myTickets: number | null;
  initialGameId?: string; // 다른 사람 판을 관전할 때
  isAdmin?: boolean;
};

type ChatLine = { key: number; id?: string; at?: string; name: string; text: string; kind?: "sys" | "me" };
type ChatRow = { id: string; member_id: string; name: string; text: string; created_at: string };

export type WordEdit = { state: string; result: string | null; reason: string | null };
type CallResult = { ok: boolean; error?: string; id?: string; pending?: boolean; game?: WordGameRow; note?: string; edit?: WordEdit };

async function callWord(payload: Record<string, unknown>): Promise<CallResult> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "로그인이 필요합니다." };
  const response = await fetch("/api/word", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  return (await response.json().catch(() => ({ ok: false, error: "응답 오류" }))) as CallResult;
}

const fmt = (n: number) => n.toLocaleString("ko-KR");
const RANK: Record<Mark, number> = { x: 1, y: 2, g: 3 };
const PENDING_RETRY_MS = 2500;
const PENDING_MAX_RETRY = 14;
const CHAT_MAX = 60;
const EDIT_POLL_MS = 2000;
const EDIT_POLL_TRIES = 20;

// 단어장 요청이 끝날 때까지 기다린다. 봇이 처리하면 처리 결과, 시간이 지나면 null
export async function waitWordEdit(id: string, call: (payload: Record<string, unknown>) => Promise<{ edit?: WordEdit }>) {
  for (let i = 0; i < EDIT_POLL_TRIES; i += 1) {
    await new Promise((r) => setTimeout(r, EDIT_POLL_MS));
    const { edit } = await call({ action: "editStatus", id });
    if (edit && edit.state !== "requested") return edit;
  }
  return null;
}

// 채팅 입력칸 등에 쓰는 중이면 게임 자판으로 가로채지 않는다
const isTypingField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

function chatTime(value: string) {
  const d = new Date(value);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function shortDate(value: string) {
  const d = new Date(value);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// ── 관전: 하는 사람이 지금 하고 있는지 · 쉬는 중인지 ──
type PlayerPresence = { online: boolean; active: boolean };
const TYPING_FRESH_MS = 8000; // 이 안에 글자를 쳤으면 '입력하는 중'
const THINKING_MS = 3 * 60 * 1000; // 화면은 켜 두었는데 이만큼 입력이 없으면 '생각 중'

export function agoText(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 10) return "방금";
  if (s < 60) return `${s}초 전`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 전`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분 전`;
}

// 시계는 이 줄만 다시 그린다 (게임 화면 전체를 다시 그리지 않게)
function WordPlayerStatus({ game, presence, typingAt, fromKakao }: { game: WordGameRow; presence: PlayerPresence | null; typingAt: number; fromKakao: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const started = new Date(game.created_at).getTime();
  const saved = game.updated_at ? new Date(game.updated_at).getTime() : started;
  const lastInput = Math.max(saved, typingAt);
  const quiet = now - lastInput;
  const typing = typingAt > 0 && now - typingAt < TYPING_FRESH_MS;
  let icon = "⏳";
  let text = "접속 확인 중";
  let tone = "wait";
  if (typing) [icon, text, tone] = ["✍️", "입력하는 중", "live"];
  else if (fromKakao) [icon, text, tone] = ["💬", "카톡에서 진행 중", quiet > THINKING_MS ? "off" : "live"];
  else if (presence?.online && presence.active) [icon, text, tone] = ["🟢", quiet > THINKING_MS ? "화면은 켜 두고 생각 중" : "게임 화면 보는 중", "live"];
  else if (presence?.online) [icon, text, tone] = ["🌙", "자리 비움 (다른 화면)", "away"];
  else if (presence) [icon, text, tone] = ["💤", "게임 화면을 닫았어요", "off"];
  const inputText = game.tries > 0 || typingAt > 0 ? `마지막 입력 ${agoText(quiet)}` : "아직 입력 없음";
  return (
    <div className={`wdPlayerState ${tone}`} role="status">
      <b>{icon} {text}</b>
      <span>{inputText} · 시작 {agoText(now - started)}</span>
    </div>
  );
}

export default function WordGame({ onClose, onBack, currentMemberId, myName, myPoints, myTickets, initialGameId, isAdmin }: Props) {
  const [games, setGames] = useState<WordGameRow[]>([]);
  const [game, setGame] = useState<WordGameRow | null>(null);
  const [typed, setTyped] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const [menu, setMenu] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [recordTab, setRecordTab] = useState<"mine" | "all">("mine");
  const [allGames, setAllGames] = useState<WordGameRow[]>([]);
  const [allLoaded, setAllLoaded] = useState(false);
  const [autoNote, setAutoNote] = useState(false); // 🎫 자동 구매 안내: 시작할 때 잠깐만
  const retry = useRef<{ key: string; count: number; timer: ReturnType<typeof setTimeout> | null }>({ key: "", count: 0, timer: null });
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [chatText, setChatText] = useState("");
  // 확인창 (카톡 안 브라우저는 window.confirm 이 안 뜨는 경우가 있어 화면 안에 직접 띄운다)
  const [ask, setAsk] = useState<{ title: string; text: string; yes: string; onYes: () => void } | null>(null);
  // 채팅 입력 중(휴대폰 키보드가 올라옴): 판을 줄이고 자모 자판 · 도움 버튼을 잠깐 숨긴다
  const [chatting, setChatting] = useState(false);
  const blurTimer = useRef<number | undefined>(undefined);
  const pressedOutside = useRef(false);
  const [viewers, setViewers] = useState<string[]>([]);
  // 관전: 하는 사람이 게임 화면을 띄워 두었는지 (null = 아직 확인 전) · 마지막으로 글자를 친 시각
  const [playerPresence, setPlayerPresence] = useState<PlayerPresence | null>(null);
  const [typingAt, setTypingAt] = useState(0);
  const [fromKakao, setFromKakao] = useState(false); // 카톡에서 시작한 판: 어느 쪽에서든 입력 · 채팅은 스레드로 전달
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const chatKey = useRef(0);
  const chatLogRef = useRef<HTMLDivElement | null>(null);
  const chatAtBottom = useRef(true); // 위로 올려 지난 채팅을 보는 중이면 false
  const [showDict, setShowDict] = useState(false);
  const [wordAct, setWordAct] = useState<{ gameId: string; busy: boolean; text: string } | null>(null);
  const spectating = !!game && game.member_id !== currentMemberId;

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("word_games")
      .select(WORD_GAME_COLUMNS)
      .eq("member_id", currentMemberId)
      .order("created_at", { ascending: false })
      .limit(30);
    const rows = (data ?? []) as unknown as WordGameRow[];
    setGames(rows);
    setLoaded(true);
    return rows;
  }, [currentMemberId]);

  // 처음: 관전할 판 · 아니면 내가 하던 판 이어서
  useEffect(() => {
    void load().then(async (rows) => {
      if (initialGameId) {
        const { data } = await supabase.from("word_games").select(WORD_GAME_LIVE_COLUMNS).eq("id", initialGameId).maybeSingle();
        if (data) return setGame(data as unknown as WordGameRow);
      }
      const live = rows.find((r) => r.status === "escrow" || r.status === "playing");
      if (live) setGame(live);
    });
  }, [load, initialGameId]);

  // 👥 모두의 기록 (끝난 판 최근 30개)
  useEffect(() => {
    if (recordTab !== "all" || game) return;
    void supabase
      .from("word_games")
      .select(WORD_GAME_COLUMNS)
      .in("status", ["won", "lost"])
      .order("finished_at", { ascending: false })
      .limit(30)
      .then(({ data }) => {
        setAllGames((data ?? []) as unknown as WordGameRow[]);
        setAllLoaded(true);
      });
  }, [recordTab, game]);

  const addChat = useCallback((line: Omit<ChatLine, "key">) => {
    chatKey.current += 1;
    const key = chatKey.current;
    setChat((list) => (line.id && list.some((l) => l.id === line.id) ? list : [...list.slice(-(CHAT_MAX - 1)), { ...line, key }]));
  }, []);

  useEffect(() => {
    const log = chatLogRef.current;
    if (log && chatAtBottom.current) log.scrollTop = log.scrollHeight;
  }, [chat]);

  // 채팅 칸 높이가 바뀌어도(키보드가 닫힐 때 등) 최신 채팅을 그대로 보여 준다
  const chatOpen = !!game;
  useEffect(() => {
    const log = chatLogRef.current;
    if (!log) return;
    chatAtBottom.current = true;
    const observer = new ResizeObserver(() => {
      if (chatAtBottom.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, [chatOpen]);

  // ── 실시간 채널: 관전 · 채팅 · 입력 중인 글자 ──
  const gameId = game?.id ?? "";
  const playerId = game?.member_id ?? "";
  const gameCreated = game?.created_at ?? "";
  const chatPlayer = useRef("");
  const refetch = useCallback(async (id: string) => {
    const { data } = await supabase.from("word_games").select(WORD_GAME_LIVE_COLUMNS).eq("id", id).maybeSingle();
    if (data) setGame(data as unknown as WordGameRow);
  }, []);
  useEffect(() => {
    if (!gameId) {
      chatPlayer.current = ""; // 목록으로 나가면 다음에 열 때 새로 읽는다
      return;
    }
    // 같은 사람이 '한 판 더'로 이어 하면 채팅도 이어진다 (다른 사람 판으로 바뀔 때만 비운다)
    const sameRun = chatPlayer.current === playerId;
    chatPlayer.current = playerId;
    if (!sameRun) setChat([]);
    else addChat({ name: "", text: "── 🔄 다음 판 ──", kind: "sys" });
    const watching = playerId !== currentMemberId;
    setPlayerPresence(null);
    setTypingAt(0);
    // 지난 채팅: 이 판 + 같은 사람이 1시간 안에 이어서 한 판들 (자리를 비운 사이 남긴 힌트도 보이게)
    void (async () => {
      const since = new Date(new Date(gameCreated).getTime() - 60 * 60 * 1000).toISOString();
      const { data: run } = await supabase
        .from("word_games")
        .select("id")
        .eq("member_id", playerId)
        .gte("created_at", since)
        .lte("created_at", gameCreated)
        .order("created_at", { ascending: false })
        .limit(6);
      const ids = Array.from(new Set([gameId, ...((run ?? []) as Array<{ id: string }>).map((r) => r.id)]));
      const { data } = await supabase
        .from("word_chat")
        .select("id,member_id,name,text,created_at")
        .in("game_id", ids)
        .order("created_at", { ascending: false })
        .limit(CHAT_MAX);
      // 이어 하는 중이면 이미 보이는 채팅은 그대로 두고 빠진 것만 붙는다 (중복은 id 로 거른다)
      for (const row of ((data ?? []) as ChatRow[]).reverse()) {
        addChat({ id: row.id, at: row.created_at, name: row.name, text: row.text, kind: row.member_id === currentMemberId && row.name === myName ? "me" : undefined });
      }
    })();
    const channel = supabase
      .channel(`word-${gameId}`, { config: { broadcast: { self: false }, presence: { key: currentMemberId } } })
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState() as Record<string, Array<{ name?: string; active?: boolean }>>;
        setViewers(Object.entries(state).filter(([id]) => id !== playerId).map(([, metas]) => metas[0]?.name ?? "?"));
        // 하는 사람이 이 판 화면에 들어와 있는가 · 다른 앱/탭으로 갔는가 (예전 화면은 active 를 안 보내므로 보는 중으로 친다)
        if (watching) {
          const metas = state[playerId] ?? [];
          setPlayerPresence({ online: metas.length > 0, active: metas.some((m) => m.active !== false) });
        }
      })
      .on("presence", { event: "join" }, ({ key, newPresences }) => {
        const name = (newPresences[0] as { name?: string } | undefined)?.name;
        if (key !== currentMemberId && key !== playerId && name) addChat({ name: "", text: `👀 ${name}님이 관전을 시작했어요`, kind: "sys" });
      })
      .on("broadcast", { event: "chat" }, ({ payload }) => {
        const data = payload as { id?: string; at?: string; name?: string; text?: string };
        if (data.text) addChat({ id: data.id, at: data.at, name: String(data.name ?? "").slice(0, 10), text: String(data.text).slice(0, 80) });
      })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const jamo = (payload as { jamo?: unknown }).jamo;
        if (watching && Array.isArray(jamo)) {
          setTyped(jamo.slice(0, WORD_LEN).map(String));
          if (jamo.length > 0) setTypingAt(Date.now());
        }
      })
      .on("broadcast", { event: "game" }, () => {
        if (watching) {
          setTyped([]);
          void refetch(gameId);
        }
      })
      .subscribe((state) => {
        if (state === "SUBSCRIBED") void channel.track({ name: myName, active: document.visibilityState !== "hidden" });
      });
    channelRef.current = channel;
    // 다른 앱 · 탭으로 가면 관전자에게 '자리 비움'으로 보인다
    const onVisibility = () => {
      channel.track({ name: myName, active: document.visibilityState !== "hidden" }).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [gameId, playerId, gameCreated, currentMemberId, myName, addChat, refetch]); // eslint-disable-line react-hooks/exhaustive-deps

  // 사이트에서 시작한 판도 카톡 !단어 로 가져가면 카톡 판이 되므로 진행 중에는 계속 확인한다
  const gamePlaying = game?.status === "playing";
  useEffect(() => {
    setFromKakao(false);
    if (!gameId) return;
    const check = () =>
      void supabase
        .from("word_games")
        .select("source")
        .eq("id", gameId)
        .maybeSingle()
        .then(({ data }) => setFromKakao((data as { source?: string } | null)?.source === "kakao"));
    check();
    if (!gamePlaying) return;
    const timer = setInterval(check, 4000);
    return () => clearInterval(timer);
  }, [gameId, gamePlaying]);

  // 카톡에서 끝난 판도 기록에 바로 보이게
  const gameStatus = game?.status;
  useEffect(() => {
    if (fromKakao && (gameStatus === "won" || gameStatus === "lost")) void load();
  }, [fromKakao, gameStatus, load]);

  // 자동 구매 안내는 판이 시작될 때 5초만 보여 준다
  const autoKey = game && game.status === "playing" && game.auto_bought && game.tries === 0 && game.member_id === currentMemberId ? game.id : "";
  useEffect(() => {
    if (!autoKey) return setAutoNote(false);
    setAutoNote(true);
    const timer = window.setTimeout(() => setAutoNote(false), 5000);
    return () => window.clearTimeout(timer);
  }, [autoKey]);

  // 관전: 실시간이 끊겨도 따라가게 가끔 다시 읽고, 끝나면 그 사람의 다음 판으로 넘어간다
  // 카톡 판: 카톡 입력 · 스레드 대화는 실시간으로 오지 않아서 내 판도 다시 읽는다
  useEffect(() => {
    if (!game || (!spectating && !fromKakao)) return;
    const timer = setInterval(async () => {
      if (game.status === "escrow" || game.status === "playing") {
        void refetch(game.id);
        if (!fromKakao) return;
        const { data } = await supabase
          .from("word_chat")
          .select("id,member_id,name,text,created_at")
          .eq("game_id", game.id)
          .order("created_at", { ascending: false })
          .limit(10);
        for (const row of ((data ?? []) as ChatRow[]).reverse()) {
          if (row.member_id !== currentMemberId || row.name !== myName) addChat({ id: row.id, at: row.created_at, name: row.name, text: row.text });
        }
        return;
      }
      if (!spectating) return;
      if (!game.finished_at || Date.now() - new Date(game.finished_at).getTime() > 10 * 60 * 1000) return;
      const { data } = await supabase
        .from("word_games")
        .select(WORD_GAME_LIVE_COLUMNS)
        .eq("member_id", game.member_id)
        .in("status", ["escrow", "playing"])
        .gt("created_at", game.created_at)
        .limit(1);
      const next = (data ?? [])[0] as unknown as WordGameRow | undefined;
      if (next) {
        setShowResult(false);
        setTyped([]);
        setGame(next);
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [spectating, fromKakao, game, refetch, addChat, currentMemberId, myName]);

  // 내가 치는 글자를 관전자에게
  useEffect(() => {
    if (spectating || !game || game.status !== "playing") return;
    void channelRef.current?.send({ type: "broadcast", event: "typing", payload: { jamo: typed } });
  }, [typed, spectating, game]);

  function askHelp() {
    if (!game) return;
    setAsk({
      title: "🆘 도움 요청",
      text: "카톡방에 도움 요청을 보낼까요?\n지금까지 입력한 칸과 관전 링크가 함께 올라가요.",
      yes: "보내기",
      onYes: () => void sendHelp(),
    });
  }

  async function sendHelp() {
    if (!game) return;
    const id = game.id;
    const result = await callWord({ action: "help", gameId: id });
    if (!result.ok) return setMessage(result.error ?? "요청하지 못했습니다.");
    setMessage("📣 도움 요청 중… (카톡 봇이 올려요)");
    // 봇이 실제로 올렸는지 확인한다
    for (let i = 0; i < 10; i += 1) {
      await new Promise((r) => setTimeout(r, 2000));
      const status = (await callWord({ action: "helpStatus", gameId: id })) as CallResult & { sent?: boolean };
      if (status.sent) return setMessage("✅ 카톡방에 도움을 요청했어요. 링크로 들어와 같이 볼 수 있어요.");
    }
    setMessage("⚠️ 카톡 봇이 아직 알림을 올리지 않았어요. 봇이 켜져 있는지 확인해 주세요. (word_bridge.py)");
  }

  async function sendChat() {
    const text = chatText.trim().slice(0, 80);
    if (!text || !game) return;
    setChatText("");
    chatAtBottom.current = true;
    const at = new Date().toISOString();
    addChat({ name: myName, text, kind: "me", at });
    // 저장해 두고(나중에 와도 보이게) 지금 보는 사람들에게는 바로 보낸다
    const result = (await callWord({ action: "chat", gameId: game.id, text })) as CallResult & { chatId?: string };
    if (!result.ok) setMessage(result.error ?? "채팅을 저장하지 못했어요.");
    void channelRef.current?.send({ type: "broadcast", event: "chat", payload: { id: result.chatId, at, name: myName, text } });
  }

  // 🗑️ 정답 단어 삭제: 관리자는 바로, 회원은 요청 (봇이 AI 로 판단)
  async function removeAnswer() {
    if (!game?.answer) return;
    const id = game.id;
    setWordAct({ gameId: id, busy: true, text: isAdmin ? "🗑️ 삭제하는 중…" : "🤖 AI가 확인하는 중…" });
    const result = await callWord(isAdmin ? { action: "dictEdit", op: "delete", word: game.answer } : { action: "wordRequest", gameId: id });
    if (!result.ok) return setWordAct({ gameId: id, busy: false, text: `❌ ${result.error ?? "요청하지 못했습니다."}` });
    if (!result.id) return setWordAct({ gameId: id, busy: false, text: result.note ?? "" });
    const edit = await waitWordEdit(result.id, callWord);
    let text = "⏳ 봇이 아직 처리하지 못했어요. 봇이 켜지면 자동으로 처리됩니다.";
    if (edit?.state === "asked") text = "📨 판단이 애매해서 운영진에게 물어봤어요.";
    else if (edit?.result === "deleted") text = "🗑️ 삭제했어요. 앞으로 정답으로 나오지 않아요.";
    else if (edit?.result === "kept") text = `✅ 흔히 쓰는 단어라 유지해요.${edit.reason ? `\n(${edit.reason})` : ""}`;
    else if (edit) text = `❌ ${edit.reason ?? "처리하지 못했습니다."}`;
    setWordAct({ gameId: id, busy: false, text });
  }

  // 봇이 티켓을 확인하는 동안 · 끝난 판 보상 지급을 기다리는 동안
  const waiting = game && (game.status === "escrow" || ((game.status === "won" || game.status === "lost") && game.settle_state !== "done"));
  useEffect(() => {
    if (!game || !waiting || game.member_id !== currentMemberId) return;
    const timer = setInterval(async () => {
      const { data } = await supabase.from("word_games").select(WORD_GAME_COLUMNS).eq("id", game.id).maybeSingle();
      if (!data) return;
      const row = data as unknown as WordGameRow;
      if (row.status === "escrow") {
        const waited = Date.now() - new Date(row.created_at).getTime();
        if (waited > 20000) {
          setMessage(
            waited > 60000
              ? "⚠️ 카톡 봇이 응답하지 않아요. 봇에 word_bridge.py 가 없거나 재시작 전일 수 있어요. ⋯ 메뉴에서 '시작 취소'를 할 수 있어요. (티켓은 차감되지 않았어요)"
              : "⏳ 카톡 봇이 아직 응답하지 않아요. 조금만 기다려 주세요…",
          );
        }
      }
      if (row.status === "rejected") {
        setMessage(`🚫 시작하지 못했어요. ${row.reject_reason ?? ""}`);
        setGame(null);
        void load();
        return;
      }
      if (row.status !== game.status || row.settle_state !== game.settle_state) {
        if (game.status === "escrow") setMessage("");
        setGame(row);
        void load();
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [game, waiting, load, currentMemberId]);

  useEffect(() => () => {
    if (retry.current.timer) clearTimeout(retry.current.timer);
  }, []);

  async function start() {
    setBusy(true);
    setMessage("");
    setShowResult(false);
    setTyped([]);
    const result = await callWord({ action: "start" });
    setBusy(false);
    if (!result.ok || !result.id) {
      setMessage(result.error ?? "시작하지 못했습니다.");
      return;
    }
    const rows = await load();
    setGame(rows.find((r) => r.id === result.id) ?? null);
  }

  async function quit(force = false) {
    setMenu(false);
    if (!game) return;
    if (game.status === "playing" && !force) {
      setAsk({ title: "🏳️ 포기", text: "포기할까요?\n티켓은 돌려받지 못하고, 정답을 알려드려요.", yes: "포기하기", onYes: () => void quit(true) });
      return;
    }
    const result = await callWord({ action: "quit", gameId: game.id });
    if (!result.ok) {
      setMessage(result.error ?? "포기하지 못했습니다.");
      return;
    }
    const rows = await load();
    const row = rows.find((r) => r.id === game.id) ?? null;
    setGame(row && row.status !== "rejected" ? row : null);
    if (row?.status === "lost") setShowResult(true);
  }

  const submit = useCallback(async (jamo: string[], again = false) => {
    if (!game || game.status !== "playing") return;
    if (jamo.length !== WORD_LEN) {
      setMessage(`자모 ${WORD_LEN}개를 모두 입력해 주세요.`);
      setShake(true);
      return;
    }
    const key = jamo.join("");
    if (!again) {
      if (retry.current.timer) clearTimeout(retry.current.timer);
      retry.current = { key, count: 0, timer: null };
    }
    setBusy(true);
    const result = await callWord({ action: "guess", gameId: game.id, jamo });
    setBusy(false);
    if (result.ok && result.game) {
      retry.current.key = "";
      setMessage("");
      setGame(result.game);
      setTyped([]);
      void channelRef.current?.send({ type: "broadcast", event: "game", payload: {} });
      if (result.game.status !== "playing") {
        void load();
        setTimeout(() => setShowResult(true), 1700);
      }
      return;
    }
    if (result.pending && retry.current.key === key && retry.current.count < PENDING_MAX_RETRY) {
      setMessage(`⏳ ${result.error ?? "AI 검증 중…"} (기회 차감 없음)`);
      retry.current.count += 1;
      retry.current.timer = setTimeout(() => {
        if (retry.current.key === key) void submit(jamo, true);
      }, PENDING_RETRY_MS);
      return;
    }
    retry.current.key = "";
    setMessage(result.pending ? "AI 검증이 늦어지고 있어요. 잠시 뒤 다시 입력해 주세요." : result.error ?? "입력하지 못했습니다.");
    setShake(true);
  }, [game, load]);

  const press = useCallback((key: string) => {
    if (!game || game.status !== "playing" || busy || game.member_id !== currentMemberId) return;
    if (key === "back") {
      if (retry.current.key) setMessage(""); // 검증 기다리기를 그만두면 안내도 지운다
      retry.current.key = "";
      setTyped((t) => t.slice(0, -1));
      return;
    }
    setTyped((t) => (t.length < WORD_LEN ? [...t, key] : t));
  }, [game, busy, currentMemberId]);

  // 컴퓨터 자판: 한/영 상관없이 자판 위치(code)로 읽는다
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTypingField(event.target)) return;
      if (event.key === "Backspace") {
        event.preventDefault(); // 웨일 등 일부 브라우저: 백스페이스 = 뒤로 가기
        return press("back");
      }
      if (event.key === "Enter") {
        event.preventDefault();
        return void submit(typed);
      }
      const letter = event.code.startsWith("Key") ? QWERTY[event.code.slice(3).toLowerCase()] : undefined;
      if (letter) {
        event.preventDefault();
        press(letter);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, submit, typed]);

  useEffect(() => {
    if (!shake) return;
    const timer = setTimeout(() => setShake(false), 450);
    return () => clearTimeout(timer);
  }, [shake]);

  // 자판 색: 가장 좋은 결과로
  const keyMarks: Record<string, Mark> = {};
  for (const row of game?.history ?? []) {
    row.jamo.forEach((j, i) => {
      const mark = row.result[i];
      if (!keyMarks[j] || RANK[mark] > RANK[keyMarks[j]]) keyMarks[j] = mark;
    });
  }

  const finished = game && (game.status === "won" || game.status === "lost");
  const kakaoNote = !fromKakao || game?.status !== "playing" ? "" : spectating ? "📱 카톡과 이어진 판이에요. 채팅은 카톡 스레드로 전달돼요" : "📱 카톡과 이어진 판이에요. 어느 쪽에서 입력해도 돼요";
  const history = game?.history ?? [];
  const preview = typed.length === WORD_LEN ? composeWords(typed) : [];
  const record = games.filter((g) => g.status === "won" || g.status === "lost");
  const wins = record.filter((g) => g.status === "won").length;

  return (
    <div
      className="meetingModalBackdrop gameBackdrop"
      role="presentation"
      // 바깥을 '눌렀다 뗀' 때만 닫는다 (창 안에서 누르고 화면이 바뀐 뒤 바깥에서 떼면 닫히던 문제)
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedOutside.current) onClose();
        pressedOutside.current = false;
      }}
    >
      <section className={`meetingModal gameModal wdModal ${chatting && game ? "chatting" : ""}`} role="dialog" aria-modal="true">
        <header className="wdHeader">
          <button className="wdIcon" aria-label="뒤로" onClick={spectating && !finished ? onBack : game && !finished ? () => setMenu((m) => !m) : game ? () => setGame(null) : onBack}>
            ‹
          </button>
          <h2>단어게임</h2>
          <ColorModeButton />
          <button className="wdIcon" aria-label="메뉴" onClick={() => setMenu((m) => !m)}>
            ⋯
          </button>
          {menu && (
            <div className="wdMenu" onClick={() => setMenu(false)}>
              {!spectating && game?.status === "playing" && <button onClick={() => void quit()}>🏳️ 포기하기</button>}
              {!spectating && game?.status === "escrow" && <button onClick={() => void quit()}>✖ 시작 취소</button>}
              {game && <button onClick={() => setGame(null)}>📋 내 기록</button>}
              {isAdmin && <button onClick={() => setShowDict(true)}>🛠 단어 관리</button>}
              <button onClick={onBack}>🎮 게임 목록</button>
              <button onClick={onClose}>✕ 닫기</button>
            </div>
          )}
        </header>

        {!game ? (
          <div className="wdLobby">
            <div className="wdIntro">
              <strong>📝 단어를 자모로 풀어서 5칸 안에 맞혀요</strong>
              <p>
                예) 학교 → ㅎ ㅏ ㄱ ㄱ ㅛ · 과자 → ㄱ ㅗ ㅏ ㅈ ㅏ
                <br />
                <span className="wdChip g">ㅇ</span> 자리까지 맞음 <span className="wdChip y">ㅇ</span> 들어 있지만 자리가 다름{" "}
                <span className="wdChip x">ㅇ</span> 없음
              </p>
              <ul>
                <li>🎫 티켓 1장 (없으면 {TICKET_PRICE}점으로 자동 구매) · 기회 {MAX_TRIES}번</li>
                <li>
                  💎 정답 보상:{" "}
                  {Object.entries(REWARDS)
                    .map(([n, p]) => `${n}번 ${p}`)
                    .join(" · ")}
                  점
                </li>
                <li>🤖 단어장에 없는 단어는 AI가 확인해요 (기회 차감 없음) · 카톡 !단어 전적에 합산</li>
              </ul>
              <span className="wdMine">
                내 점수 💎 {myPoints !== null ? fmt(myPoints) : "-"} · 티켓 🎫 {myTickets ?? "-"}
              </span>
            </div>
            {message && <div className="omokMessage">{message}</div>}
            <div className="wdRecord">
              <div className="wdTabs" role="tablist">
                <button role="tab" aria-selected={recordTab === "mine"} className={recordTab === "mine" ? "on" : ""} onClick={() => setRecordTab("mine")}>📋 내 기록</button>
                <button role="tab" aria-selected={recordTab === "all"} className={recordTab === "all" ? "on" : ""} onClick={() => setRecordTab("all")}>👥 모두의 기록</button>
              </div>
              {recordTab === "mine" && (
                <span>
                  {record.length}판 · 정답 {wins}번{record.length ? ` (${Math.round((wins / record.length) * 100)}%)` : ""}
                </span>
              )}
            </div>
            <div className="wdRecent">
              {recordTab === "mine" && loaded && record.length === 0 && <span className="muted">아직 기록이 없어요.</span>}
              {recordTab === "all" && allLoaded && allGames.length === 0 && <span className="muted">아직 기록이 없어요.</span>}
              {(recordTab === "mine" ? record.slice(0, 15) : allGames).map((g) => (
                <button key={g.id} className={`wdRecentRow ${recordTab === "all" ? "withName" : ""}`} onClick={() => { setGame(g); setShowResult(false); }}>
                  <span>{shortDate(g.created_at)}</span>
                  {recordTab === "all" && <i>{g.name}</i>}
                  <b>{g.answer ?? "-"}</b>
                  <em className={g.status}>{g.status === "won" ? `🎉 ${g.tries}번 만에 +${g.reward}점` : "💀 실패"}</em>
                </button>
              ))}
            </div>
            <div className="wdBottom">
              <button className="wdBig" disabled={busy} onClick={() => void start()}>
                {busy ? "시작하는 중…" : "시작하기"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="wdPlay">
              {!spectating && game.status === "playing" && (
                <button className="wdHelp" onClick={askHelp}>🆘 도움!</button>
              )}
              {(spectating || viewers.length > 0) && (
                <div className="wdWatch">
                  <b>{spectating ? `👀 ${game.name}님 관전 중` : "👀 관전"} · {viewers.length}명</b>
                  {viewers.length > 0 && <span>{viewers.join(" · ")}</span>}
                </div>
              )}
              {spectating && game.status === "playing" && (
                <WordPlayerStatus game={game} presence={playerPresence} typingAt={typingAt} fromKakao={fromKakao} />
              )}
              <div className="wdHint">
                {game.status === "escrow"
                  ? "🎫 티켓 확인 중… (카톡 봇이 처리해요)"
                  : finished
                    ? game.status === "won"
                      ? `🎉 ${game.tries}번 만에 정답!`
                      : `💀 정답은 [${game.answer ?? "?"}]`
                    : `힌트: ${game.hint_len ?? "?"}글자 단어 · 남은 기회 ${game.max_tries - game.tries}번`}
              </div>
              {/* 판은 남은 공간(가로 · 세로 중 작은 쪽)에 딱 맞게 줄어든다 — 접은 폴드처럼 좁거나 낮은 화면 */}
              <div className="wdBoardWrap">
              <div className="wdBoard">
                {Array.from({ length: MAX_TRIES }, (_, r) => {
                  const done = history[r];
                  const current = !done && r === history.length && game.status === "playing";
                  return (
                    <div key={r} className={`wdRow ${current && shake ? "shake" : ""}`}>
                      {Array.from({ length: WORD_LEN }, (_, c) => {
                        const letter = done ? done.jamo[c] : current ? typed[c] : "";
                        const mark = done ? done.result[c] : "";
                        return (
                          <div
                            key={c}
                            className={`wdTile ${mark} ${done ? "flip" : ""} ${letter && !done ? "typed" : ""}`}
                            style={done ? { animationDelay: `${c * 0.12}s` } : undefined}
                          >
                            {letter}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
              </div>
              <div className="wdNote">
                {message || (preview.length ? `👉 ${preview.join(" · ")}` : autoNote ? `🎫 티켓 자동 구매 (-${TICKET_PRICE}점)` : kakaoNote)}
              </div>
            </div>
            <div className="wdChat">
              <div
                className="wdChatLog"
                ref={chatLogRef}
                onScroll={(event) => {
                  const log = event.currentTarget;
                  chatAtBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
                }}
              >
                {chat.length === 0 && (
                  <span className="muted">{fromKakao ? "채팅은 카톡 스레드로도 전달돼요 💬" : spectating ? "같이 보면서 힌트를 나눠 보세요 💬" : "관전하는 사람들과 채팅할 수 있어요 💬"}</span>
                )}
                {chat.map((line) => (
                  <div key={line.key} className={`wdChatLine ${line.kind ?? ""}`}>
                    {line.at && <time>{chatTime(line.at)}</time>}
                    {line.name && <b>{line.name}</b>} {line.text}
                  </div>
                ))}
              </div>
              <form
                className="wdChatInput"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendChat();
                }}
              >
                <input
                  value={chatText}
                  onChange={(event) => setChatText(event.target.value)}
                  onFocus={() => {
                    window.clearTimeout(blurTimer.current);
                    setChatting(true);
                  }}
                  onBlur={() => {
                    // 보내기를 누를 때 잠깐 포커스가 빠져도 화면이 출렁이지 않게 조금 늦게 푼다
                    window.clearTimeout(blurTimer.current);
                    blurTimer.current = window.setTimeout(() => setChatting(false), 200);
                  }}
                  placeholder="채팅"
                  maxLength={80}
                  enterKeyHint="send"
                  autoComplete="off"
                  aria-label="채팅 입력"
                />
                <button type="submit" aria-label="보내기" onPointerDown={(event) => event.preventDefault()}>↑</button>
              </form>
            </div>
            {/* 관전자도 자판을 본다 (남은 자모 확인용 · 누를 수는 없음) */}
            <div className={`wdKeys ${spectating ? "view" : ""}`}>
              {KEY_ROWS.map((row, i) => (
                <div className="wdKeyRow" key={i}>
                  {row.map((k) => (
                    <button key={k} className={`wdKey ${keyMarks[k] ?? ""}`} onClick={() => press(k)} disabled={spectating || game.status !== "playing"}>
                      {k}
                    </button>
                  ))}
                  {i === 0 && (
                    <button className="wdKey back" aria-label="지우기" onClick={() => press("back")} disabled={spectating || game.status !== "playing"}>
                      ←
                    </button>
                  )}
                </div>
              ))}
              {finished ? (
                <button className="wdBig" onClick={() => setShowResult(true)}>결과보기</button>
              ) : spectating ? null : (
                <button
                  className="wdBig"
                  disabled={busy || game.status !== "playing" || typed.length !== WORD_LEN}
                  onClick={() => void submit(typed)}
                >
                  {game.status === "escrow" ? "티켓 확인 중…" : busy ? "확인 중…" : "입력"}
                </button>
              )}
            </div>
          </>
        )}

        {ask && (
          <div className="wdResultBack" onClick={() => setAsk(null)}>
            <div className="wdResult wdAsk" onClick={(e) => e.stopPropagation()}>
              <strong>{ask.title}</strong>
              <p>{ask.text}</p>
              <div className="wdResultButtons">
                <button className="wdBig" onClick={() => { const go = ask.onYes; setAsk(null); go(); }}>{ask.yes}</button>
                <button className="smallButton ghost" onClick={() => setAsk(null)}>취소</button>
              </div>
            </div>
          </div>
        )}

        {showDict && <WordDictAdmin call={callWord} onClose={() => setShowDict(false)} />}

        {showResult && game && finished && (
          <div className="wdResultBack" onClick={() => setShowResult(false)}>
            <div className="wdResult" onClick={(e) => e.stopPropagation()}>
              <span className="wdResultIcon">{game.status === "won" ? "🎉" : "💀"}</span>
              <strong>{spectating ? `${game.name}님 · ` : ""}{game.status === "won" ? `${game.tries}번 만에 정답!` : "아쉬워요"}</strong>
              <div className="wdAnswer">{game.answer ?? "?"}</div>
              <div className="wdMini">
                {game.history.map((row, i) => (
                  <div key={i}>
                    {row.result.map((m, j) => (
                      <i key={j} className={m} />
                    ))}
                  </div>
                ))}
              </div>
              {game.status === "won" && (
                <p>
                  💎 +{game.reward}점 {game.settle_state === "done" ? "지급 완료" : "· 카톡 봇이 지급 중…"}
                </p>
              )}
              {game.answer && (wordAct?.gameId === game.id && !wordAct.busy ? (
                <p className="wdWordNote">{wordAct.text}</p>
              ) : (
                <button className="wdWordAct" disabled={wordAct?.gameId === game.id} onClick={() => void removeAnswer()}>
                  {wordAct?.gameId === game.id ? wordAct.text : isAdmin ? "🗑️ 이 단어 삭제" : "🙋 이상한 단어예요 (삭제 요청)"}
                </button>
              ))}
              <div className="wdResultButtons">
                <button className="wdBig" disabled={busy} onClick={() => void start()}>{spectating ? "나도 도전" : "한 판 더"}</button>
                <button className="smallButton ghost" onClick={() => { setShowResult(false); setGame(null); }}>내 기록</button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

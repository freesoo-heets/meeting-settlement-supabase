"use client";

import { useGameViewport } from "./useGameViewport";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import OmokGame, { type Opponent } from "./OmokGame";
import AlkkagiGame from "./AlkkagiGame";
import CatchMindGame from "./CatchMindGame";
import SongQuizGame from "./SongQuizGame";
import { topicLabel } from "../lib/songQuiz";
import HoldemOnline, { sweepHoldem } from "./HoldemOnline";
import RatingBoard from "./RatingBoard";
import HoldemRankBoard from "./HoldemRankBoard";
import TicketBuy from "./TicketBuy";
import WordGame, { agoText } from "./WordGame";
import { holdemTableLabel, holdemTableNumbers } from "../lib/holdemNo";

const WORD_IDLE_MS = 60 * 1000; // 목록: 이만큼 입력이 없으면 💤

export type GameKind = "omok" | "alkkagi" | "catch" | "holdem" | "word" | "song";
type RoomKind = Exclude<GameKind, "holdem" | "word" | "song">;

type StakeRow = {
  id: string;
  status: string;
  stake: number;
  host_member: string;
  host_name: string;
  guest_member: string | null;
  guest_name: string | null;
  target_member: string | null;
  is_test?: boolean;
  is_friendly?: boolean;
};

type CatchRow = {
  id: string;
  status: string;
  host_name: string;
  players: Array<{ id: string; name: string }>;
  max_players: number;
  turn_no: number;
  turn_total: number;
  is_test?: boolean;
};

type Props = {
  onClose: () => void;
  initial?: { kind: GameKind; id: string } | null;
  currentMemberId: string;
  myName: string;
  myPoints: number | null;
  myTickets: number | null;
  opponents: Opponent[];
  isAdmin?: boolean;
  pointBoard: (onClose: () => void) => ReactNode;
};

const STAKE_COLUMNS = "id,status,stake,host_member,host_name,guest_member,guest_name,target_member,is_test,is_friendly";

const GAMES: Array<{ kind: RoomKind; icon: string; name: string; desc: string }> = [
  { kind: "omok", icon: "🏁", name: "오목", desc: "렌주룰 · 점수 내기 · 1:1" },
  { kind: "alkkagi", icon: "🥏", name: "알까기", desc: "장기알 · 점수 내기 · 1:1" },
  { kind: "catch", icon: "🎨", name: "캐치마인드", desc: "그림 맞히기 · 최대 6명 · 점수 없음" },
];

async function callCatchCleanup(force: boolean) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "로그인이 필요합니다." };
  const response = await fetch("/api/catch", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "cleanup", force }),
  });
  return (await response.json().catch(() => ({ ok: false, error: "응답 오류" }))) as {
    ok: boolean;
    error?: string;
    closed?: number;
  };
}

export default function GameHub({ onClose, initial, currentMemberId, myName, myPoints: pagePoints, myTickets: pageTickets, opponents, isAdmin, pointBoard }: Props) {
  // 🎫 사이트에서 산 직후에는 봇이 알려 준 점수 · 티켓을 먼저 보여 준다 (점수판이 새로 오면 그것으로)
  const [bought, setBought] = useState<{ exp: number; tickets: number } | null>(null);
  useEffect(() => setBought(null), [pagePoints, pageTickets]);
  const myPoints = bought?.exp ?? pagePoints;
  const myTickets = bought?.tickets ?? pageTickets;
  const [showTicket, setShowTicket] = useState(false);
  useGameViewport(); // 휴대폰: 뒤 페이지 스크롤 막기 · 키보드 높이에 맞추기
  const [active, setActive] = useState<{ kind: GameKind; id: string } | null>(initial ?? null);
  const [omok, setOmok] = useState<StakeRow[]>([]);
  const [alkkagi, setAlkkagi] = useState<StakeRow[]>([]);
  const [catchRooms, setCatchRooms] = useState<CatchRow[]>([]);
  const [songLobby, setSongLobby] = useState<{ status: string; phase: string | null; opener_name: string | null; topic: string } | null>(null);
  const [holdemTables, setHoldemTables] = useState<Array<{ id: string; status: string; host_name: string; is_friendly: boolean; max_seats: number; hand_no: number; created_at: string; view: { players?: Array<{ name: string; empty?: boolean }> } }>>([]);
  const [holdemNos, setHoldemNos] = useState<Record<string, number>>({});
  // quietMs: 마지막 입력(또는 시작) 뒤 지난 시간 — 읽은 시각 기준
  const [wordLive, setWordLive] = useState<Array<{ id: string; name: string; status: string; tries: number; max_tries: number; member_id: string; quietMs: number }>>([]);
  const [ratingKind, setRatingKind] = useState<"omok" | "alkkagi" | null>(null);
  const [showHoldemRank, setShowHoldemRank] = useState(false);
  const [showPoints, setShowPoints] = useState(false);

  // 📱 휴대폰 · 브라우저 뒤로가기: 사이트를 떠나지 않고 창을 한 단계씩 닫는다
  //  화면을 열 때 기록을 한 칸씩 넣고, 뒤로가기는 그 칸을 빼기만 한다
  //  (뒤로가기 뒤에 칸을 다시 넣으면 터치 없이 만든 기록이 되어 브라우저가 건너뛰고 사이트를 나가 버린다)
  const level = 1 + (active ? 1 : 0) + (showTicket || ratingKind || showHoldemRank || showPoints ? 1 : 0);
  const pushed = useRef(0);
  const ownPops = useRef(0); // ‹ · × 로 닫으며 직접 뺀 칸 (뒤로가기가 아니다)
  const closeHub = useRef(onClose);
  closeHub.current = onClose;
  useEffect(() => {
    while (pushed.current < level) {
      pushed.current += 1;
      window.history.pushState({ gameHub: pushed.current }, "");
    }
    if (pushed.current > level) {
      ownPops.current += 1;
      window.history.go(level - pushed.current);
      pushed.current = level;
    }
  }, [level]);
  useEffect(() => {
    let backed = false;
    const onBackKey = (event: PopStateEvent) => {
      if (ownPops.current > 0) {
        ownPops.current -= 1;
        return;
      }
      const to = Number((event.state as { gameHub?: number } | null)?.gameHub ?? 0);
      pushed.current = to;
      if (to < 1) {
        backed = true;
        closeHub.current();
        return;
      }
      setShowTicket(false);
      setRatingKind(null);
      setShowHoldemRank(false);
      setShowPoints(false);
      setActive(null);
    };
    window.addEventListener("popstate", onBackKey);
    return () => {
      window.removeEventListener("popstate", onBackKey);
      if (backed) return;
      // × 로 닫음: 넣어 둔 칸을 뺀다 (닫으면서 정리한 주소는 그대로)
      const url = window.location.href;
      window.addEventListener("popstate", () => window.history.replaceState(window.history.state, "", url), { once: true });
      window.history.go(-pushed.current);
    };
  }, []);

  const lobbyRequest = useRef<Promise<void> | null>(null);
  const lastSweep = useRef(0);
  const load = useCallback(async () => {
    if (lobbyRequest.current) return lobbyRequest.current;
    const request = (async () => {
    const [o, a, c, h, w, s] = await Promise.all([
      supabase.from("omok_games").select(STAKE_COLUMNS).in("status", ["open", "challenge", "escrow", "playing"]).order("created_at", { ascending: false }).limit(20),
      supabase.from("alkkagi_games").select(STAKE_COLUMNS).in("status", ["open", "challenge", "escrow", "playing"]).order("created_at", { ascending: false }).limit(20),
      supabase.from("catch_rooms").select("id,status,host_name,players,max_players,turn_no,turn_total,is_test").in("status", ["waiting", "playing"]).order("created_at", { ascending: false }).limit(20),
      supabase.from("holdem_tables").select("id,status,host_name,is_friendly,max_seats,hand_no,created_at,view").in("status", ["waiting", "playing"]).order("created_at", { ascending: false }).limit(20),
      supabase.from("word_games").select("id,name,status,tries,max_tries,member_id,updated_at").eq("status", "playing").order("created_at", { ascending: false }).limit(30),
      supabase.from("song_rooms").select("status,phase,opener_name,topic").eq("is_lobby", true).maybeSingle(),
    ]);
    if (!s.error) setSongLobby((s.data as typeof songLobby) ?? null);
    const readAt = Date.now();
    if (!w.error) setWordLive(
      ((w.data ?? []) as Array<Omit<(typeof wordLive)[number], "quietMs"> & { updated_at: string | null }>).map(({ updated_at, ...row }) => ({
        ...row,
        quietMs: updated_at ? readAt - new Date(updated_at).getTime() : 0,
      })),
    );
    if (!h.error) {
      setHoldemTables((h.data ?? []) as typeof holdemTables);
      if ((h.data ?? []).length > 0) {
        await holdemTableNumbers(supabase, (h.data ?? []) as typeof holdemTables).then(setHoldemNos).catch(() => undefined);
        if (Date.now() - lastSweep.current >= 30000) {
          lastSweep.current = Date.now();
          sweepHoldem(); // 멈춘 홀덤 테이블 정리
        }
      }
    }
    // 테스트 판은 만든 관리자에게만 보인다
    const mineOrReal = (row: StakeRow) => !row.is_test || row.host_member === currentMemberId;
    if (!o.error) setOmok(((o.data ?? []) as StakeRow[]).filter(mineOrReal));
    if (!a.error) setAlkkagi(((a.data ?? []) as StakeRow[]).filter(mineOrReal));
    if (!c.error) setCatchRooms(
      ((c.data ?? []) as CatchRow[]).filter(
        (row) => !row.is_test || row.players.some((player) => player.id === currentMemberId),
      ),
    );
    })();
    lobbyRequest.current = request;
    try { await request; } finally {
      if (lobbyRequest.current === request) lobbyRequest.current = null;
    }
  }, [currentMemberId]);

  // 로비를 열 때 유령 방 정리 (한 번)
  useEffect(() => {
    let mounted = true;
    void callCatchCleanup(false).then(async (result) => {
      if (mounted && result.closed) {
        await lobbyRequest.current?.catch(() => undefined);
        if (mounted) void load().catch(() => undefined);
      }
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, [load]);

  useEffect(() => {
    if (active) return;
    const refresh = () => { if (!document.hidden) void load().catch(() => undefined); };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load, active]);

  const back = () => {
    setActive(null);
    window.dispatchEvent(new Event("jjinchin:points-refresh"));
  };

  // 관리자 테스트: 바로 만들어 그 판으로 들어간다
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState("");
  async function startTest(kind: GameKind) {
    setTesting(true);
    setTestError("");
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const response = await fetch(`/api/${kind}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
      body: JSON.stringify({ action: "create_test" }),
    });
    const result = (await response.json().catch(() => ({ ok: false, error: "응답 오류" }))) as {
      ok: boolean;
      error?: string;
      id?: string;
    };
    setTesting(false);
    if (result.ok && result.id) setActive({ kind, id: result.id });
    else setTestError(result.error ?? `테스트를 시작하지 못했습니다. (응답: ${JSON.stringify(result).slice(0, 120)})`);
  }

  if (active?.kind === "holdem") {
    return (
      <HoldemOnline
        onClose={onClose}
        onBack={back}
        initialTableId={active.id || undefined}
        currentMemberId={currentMemberId}
        myPoints={myPoints}
        myTickets={myTickets}
        myName={myName}
      />
    );
  }

  if (active?.kind === "word") {
    return (
      <WordGame
        onClose={onClose}
        onBack={back}
        currentMemberId={currentMemberId}
        myName={myName}
        myPoints={myPoints}
        myTickets={myTickets}
        initialGameId={active.id || undefined}
        isAdmin={isAdmin}
      />
    );
  }

  if (active?.kind === "omok") {
    return (
      <OmokGame
        onClose={onClose}
        onBack={back}
        initialGameId={active.id}
        currentMemberId={currentMemberId}
        myName={myName}
        myPoints={myPoints}
        myTickets={myTickets}
        opponents={opponents}
        isAdmin={isAdmin}
      />
    );
  }
  if (active?.kind === "alkkagi") {
    return (
      <AlkkagiGame
        onClose={onClose}
        onBack={back}
        initialGameId={active.id}
        currentMemberId={currentMemberId}
        myName={myName}
        myPoints={myPoints}
        myTickets={myTickets}
        opponents={opponents}
        isAdmin={isAdmin}
      />
    );
  }
  if (active?.kind === "song") {
    return (
      <SongQuizGame
        onClose={onClose}
        onBack={back}
        currentMemberId={currentMemberId}
        myName={myName}
        myTickets={myTickets}
        isAdmin={isAdmin}
      />
    );
  }
  if (active?.kind === "catch") {
    return (
      <CatchMindGame
        onClose={onClose}
        onBack={back}
        initialRoomId={active.id}
        currentMemberId={currentMemberId}
        myName={myName}
        isAdmin={isAdmin}
      />
    );
  }

  const stakeLine = (row: StakeRow) => {
    if (row.is_test) return `🧪 테스트 대국 · ${row.host_name}`;
    if (row.status === "playing" || row.status === "escrow") return `${row.host_name} vs ${row.guest_name ?? "?"} · 진행 중`;
    if (row.status === "challenge") return `${row.host_name} → 대국신청 · 수락 대기`;
    return `${row.host_name} · 상대 구함`;
  };
  const stakeAction = (row: StakeRow) => {
    const mine = row.host_member === currentMemberId || row.guest_member === currentMemberId;
    if (mine) return "내 대국";
    if (row.status === "open") return "도전";
    if (row.status === "challenge" && row.target_member === currentMemberId) return "수락";
    return "관전";
  };

  const sections: Record<RoomKind, Array<{ id: string; line: string; sub: string; action: string; hot: boolean }>> = {
    omok: omok.map((row) => ({
      id: row.id,
      line: stakeLine(row),
      sub: row.is_friendly ? "🤝 친선전 · 점수 없음" : `💎 ${row.stake.toLocaleString("ko-KR")}점`,
      action: stakeAction(row),
      hot: row.status === "open" || (row.status === "challenge" && row.target_member === currentMemberId),
    })),
    alkkagi: alkkagi.map((row) => ({
      id: row.id,
      line: stakeLine(row),
      sub: row.is_friendly ? "🤝 친선전 · 점수 없음" : `💎 ${row.stake.toLocaleString("ko-KR")}점`,
      action: stakeAction(row),
      hot: row.status === "open" || (row.status === "challenge" && row.target_member === currentMemberId),
    })),
    catch: catchRooms.map((row) => ({
      id: row.id,
      line: `${row.is_test ? "🧪 테스트 · " : ""}${row.host_name}님의 방 · ${row.status === "waiting" ? "대기 중" : `진행 중 ${Math.min(row.turn_no + 1, row.turn_total)}/${row.turn_total}`}`,
      sub: `👥 ${row.players.length}/${row.max_players}명`,
      action: row.players.some((player) => player.id === currentMemberId)
        ? "내 방"
        : row.players.length >= row.max_players
          ? "관전"
          : "참가",
      hot: row.status === "waiting" && row.players.length < row.max_players,
    })),
  };

  return (
    <div
      className="meetingModalBackdrop gameBackdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="meetingModal gameHubModal gameModal" role="dialog" aria-modal="true">
        <div className="meetingModalHeader">
          <div>
            <span>내 점수 💎 {myPoints !== null ? myPoints.toLocaleString("ko-KR") : "-"} · 티켓 🎫 {myTickets ?? "-"}</span>
            <h2>🎮 게임</h2>
          </div>
          <div className="gameHubTools">
            <button className="smallButton" onClick={() => setShowPoints(true)}>🏆 점수순위</button>
            <button className="smallButton" onClick={() => setShowTicket(true)}>🎫 티켓구매</button>
          </div>
          <button className="modalCloseButton" onClick={onClose}>×</button>
        </div>
        {ratingKind && <RatingBoard initialKind={ratingKind} onClose={() => setRatingKind(null)} />}
        {showHoldemRank && <HoldemRankBoard onClose={() => setShowHoldemRank(false)} />}
        {showPoints && pointBoard(() => setShowPoints(false))}
        {showTicket && (
          <TicketBuy
            myPoints={myPoints}
            myTickets={myTickets}
            onBought={(exp, tickets) => setBought({ exp, tickets })}
            onClose={() => setShowTicket(false)}
          />
        )}

        {testError && <div className="omokMessage">{testError}</div>}
        <div className="gameHubGrid">
          {GAMES.map((game) => {
            const rows = sections[game.kind];
            return (
              <article className={`gameHubCard ${game.kind}`} key={game.kind}>
                <div className="gameHubHead">
                  <span className="gameHubIcon" aria-hidden="true">{game.icon}</span>
                  <div>
                    <strong>{game.name}</strong>
                    <span>{game.desc}</span>
                  </div>
                  {game.kind !== "catch" && (
                    <button className="smallButton gameHubRank" onClick={() => setRatingKind(game.kind as "omok" | "alkkagi")}>🏆 랭킹</button>
                  )}
                  <button className="smallButton" onClick={() => setActive({ kind: game.kind, id: "" })}>
                    {game.kind === "catch" ? "방 만들기" : "대국 만들기"}
                  </button>
                </div>
                {isAdmin && (
                  <button
                    className="smallButton ghost omokTestButton gameHubTest"
                    disabled={testing}
                    onClick={() => void startTest(game.kind)}
                  >
                    🧪 {game.kind === "catch" ? "테스트 방 (혼자 시작 · 출제자도 정답 입력)" : "테스트 대국 (혼자 양쪽 · 점수 없음)"}
                  </button>
                )}
                <div className="gameHubRooms">
                  {rows.length === 0 && <span className="muted">열린 방이 없습니다.</span>}
                  {rows.map((row) => (
                    <button
                      key={row.id}
                      className={`gameHubRoom ${row.hot ? "hot" : ""}`}
                      onClick={() => setActive({ kind: game.kind, id: row.id })}
                    >
                      <span>
                        <b>{row.line}</b>
                        <em>{row.sub}</em>
                      </span>
                      <i>{row.action} →</i>
                    </button>
                  ))}
                </div>
              </article>
            );
          })}
          <article className="gameHubCard word">
            <div className="gameHubHead">
              <span className="gameHubIcon" aria-hidden="true">📝</span>
              <div>
                <strong>단어게임</strong>
                <span>자모 5칸 · 5번 안에 · 티켓 1장 · 최대 300점</span>
              </div>
              <button className="smallButton" onClick={() => setActive({ kind: "word", id: "" })}>시작하기</button>
            </div>
            {wordLive.length === 0 ? (
              <div className="gameHubRooms">
                <span className="muted">지금 도전 중인 사람이 없습니다.</span>
              </div>
            ) : (
              <div className="wordLive">
                {[...wordLive].sort((a, b) => Number(b.member_id === currentMemberId) - Number(a.member_id === currentMemberId)).map((row) => {
                  const mine = row.member_id === currentMemberId;
                  // 1분 넘게 입력이 없으면 쉬는 중으로 흐리게 (관전 화면에서 자세히 보인다)
                  const idle = !mine && row.quietMs > WORD_IDLE_MS;
                  const quiet = `${row.tries > 0 ? "마지막 입력" : "시작"} ${agoText(row.quietMs)}`;
                  return (
                    <button
                      key={row.id}
                      className={mine ? "mine" : idle ? "idle" : ""}
                      title={quiet}
                      aria-label={`${row.name} ${row.tries}/${row.max_tries}번째 · ${quiet} · ${mine ? "이어하기" : "관전"}`}
                      onClick={() => setActive({ kind: "word", id: mine ? "" : row.id })}
                    >
                      <b>{idle ? "💤 " : ""}{row.name}</b>
                      <em>{row.tries}/{row.max_tries}</em>
                    </button>
                  );
                })}
              </div>
            )}
          </article>
          <article className="gameHubCard song">
            <div className="gameHubHead">
              <span className="gameHubIcon" aria-hidden="true">🎧</span>
              <div>
                <strong>노래 맞추기</strong>
                <span>늘 열린 방 · 누구나 출제(전주 · 하이라이트) · 1곡 티켓 1장 · 정답 최대 50점 · 하루 최대 300점</span>
              </div>
              <button className="smallButton" onClick={() => setActive({ kind: "song", id: "" })}>입장</button>
            </div>
            <div className="gameHubRooms">
              <button className={`gameHubRoom ${songLobby?.status === "playing" ? "hot" : ""}`} onClick={() => setActive({ kind: "song", id: "" })}>
                <span>
                  <b>
                    {songLobby?.status === "playing" || songLobby?.status === "escrow"
                      ? `🎵 ${songLobby.opener_name ?? ""}님 문제 진행 중`
                      : "출제 대기 중 · 아무나 낼 수 있어요"}
                  </b>
                  <em>{songLobby && songLobby.status !== "waiting" ? topicLabel(songLobby.topic) : "K-POP · 90년대 · 팝송 · 가수 이름"}</em>
                </span>
                <i>입장 →</i>
              </button>
            </div>
          </article>
          <article className="gameHubCard holdem">
            <div className="gameHubHead">
              <span className="gameHubIcon" aria-hidden="true">🃏</span>
              <div>
                <strong>텍사스 홀덤</strong>
                <span>바이인 1,000점 · 점수 내기 · 2~6명</span>
              </div>
              <button className="smallButton gameHubRank" onClick={() => setShowHoldemRank(true)}>🏆 랭킹</button>
              <button className="smallButton" onClick={() => setActive({ kind: "holdem", id: "" })}>방 만들기</button>
            </div>
            <div className="gameHubRooms">
              {holdemTables.length === 0 && <span className="muted">열린 방이 없습니다.</span>}
              {holdemTables.map((table) => {
                const players = (table.view?.players ?? []).filter((p) => !p.empty);
                return (
                  <button
                    key={table.id}
                    className={`gameHubRoom ${table.status === "waiting" ? "hot" : ""}`}
                    onClick={() => setActive({ kind: "holdem", id: table.id })}
                  >
                    <span>
                      <b>{holdemTableLabel(holdemNos[table.id])} · {table.status === "playing" ? `진행 중 ${table.hand_no}판째` : "대기 중"}</b>
                      <em>💎 바이인 1,000점 · 👥 {players.length}/{table.max_seats}</em>
                    </span>
                    <i>{players.length < table.max_seats ? "참가 →" : "관전 →"}</i>
                  </button>
                );
              })}
            </div>
          </article>
        </div>
      </section>
    </div>
  );
}

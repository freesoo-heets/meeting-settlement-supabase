"use client";

import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

// 🏆 홀덤 순수익 랭킹 (이번 달 / 누적) — 이번 달 1등은 🃏 메달 (이번 달 30판 이상)

type Row = { memberId: string; net: number; hands: number; sessions: number; winSessions: number };
type Data = { me: string; names: Record<string, string>; all: Row[]; month: Row[]; minHands: number };

async function fetchHoldemRank(): Promise<Data> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("로그인이 필요합니다.");
  const response = await fetch("/api/rating?kind=holdem", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  const json = await response.json().catch(() => ({ ok: false, error: "응답 오류" }));
  if (!json.ok) throw new Error(json.error ?? "불러오지 못했습니다.");
  return json as Data;
}

export default function HoldemRankBoard({ onClose }: { onClose: () => void }) {
  const [period, setPeriod] = useState<"all" | "month">("month");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetchHoldemRank()
      .then((json) => alive && setData(json))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  const rows = data ? data[period] : [];
  const min = data?.minHands ?? 30;
  const nameOf = (id: string) => data?.names[id] ?? "(탈퇴)";
  const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "-" : "±") + Math.abs(n).toLocaleString();
  // 메달 대상: 이번 달, 판 수 충족, 순수익이 플러스인 첫 사람
  const medalId = period === "month" ? rows.find((row) => row.hands >= min && row.net > 0)?.memberId : undefined;

  return (
    <div
      className="meetingModalBackdrop gameBackdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="meetingModal ratingModal" role="dialog" aria-modal="true" aria-label="홀덤 랭킹">
        <div className="meetingModalHeader">
          <div>
            <span>딴 점수(수수료 뺀 순수익) 순 · 친선전 제외</span>
            <h2>🃏 홀덤 랭킹</h2>
          </div>
          <button className="modalCloseButton" onClick={onClose}>×</button>
        </div>

        <div className="ratingTabs small">
          <button className={period === "month" ? "active" : ""} onClick={() => setPeriod("month")}>이번 달</button>
          <button className={period === "all" ? "active" : ""} onClick={() => setPeriod("all")}>누적</button>
        </div>

        {error && <div className="omokMessage">{error}</div>}
        {!data && !error && <p className="muted ratingEmpty">불러오는 중…</p>}
        {data && rows.length === 0 && <p className="muted ratingEmpty">아직 끝난 기록이 없어요.</p>}

        {data && rows.length > 0 && (
          <table className="ratingTable">
            <thead>
              <tr><th>순위</th><th>닉네임</th><th>딴 점수</th><th>기록</th></tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.memberId} className={row.memberId === data.me ? "me" : ""}>
                  <td className="rank">{index < 3 ? ["🥇", "🥈", "🥉"][index] : index + 1}</td>
                  <td className="name">{nameOf(row.memberId)}{row.memberId === medalId ? " 🃏" : ""}</td>
                  <td className="rating">{sign(row.net)}</td>
                  <td className="record">
                    {row.sessions}회 · {row.hands}판
                    <small>{row.winSessions}승 {row.sessions - row.winSessions}패(앉은 횟수 기준)</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted ratingNote">
          이번 달 딴 점수 1등에게 🃏 메달을 드려요. 이번 달 {min}판 이상, 순수익이 플러스인 사람만 대상이고 1등이 바뀌면 메달도 옮겨가요. 한 판 단위 승률은 기록하지 않아요.
        </p>
      </section>
    </div>
  );
}

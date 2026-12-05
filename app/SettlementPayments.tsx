"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";

/*
 * 💰 입금 확인 (일반 정산 · 통합 정산 공용)
 *  · 저장 단위는 모임 × 사람. 통합 정산에서 '전체 확인'을 누르면 그 사람의 모임별 줄이 한꺼번에 저장된다
 *  · 볼 수 있는 사람(운영진 · 벙주 · 입금받는 사람)에게만 그린다
 */

export type PayMeeting = { id: string; label: string; title: string; canCheck: boolean };
export type PayRow = { key: string; name: string; guest: boolean; parts: Record<string, number> };
type Check = { meeting_id: string; payer_key: string; amount: number | string; confirmed_name: string | null; confirmed_at: string };

const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
const day = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", timeZone: "Asia/Seoul" });

async function call(body: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession();
  return fetch("/api/settlement-paid", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(body),
  })
    .then((response) => response.json())
    .catch(() => ({ ok: false, error: "응답 오류" }));
}

export default function SettlementPayments({ meetings, rows, notify }: { meetings: PayMeeting[]; rows: PayRow[]; notify: (message: string) => void }) {
  const mine = useMemo(() => meetings.filter((meeting) => meeting.canCheck), [meetings]);
  const idKey = mine.map((meeting) => meeting.id).join(",");
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unpaidOnly, setUnpaidOnly] = useState(false);

  const load = useCallback(async () => {
    if (!idKey) return;
    const json = await call({ action: "list", meetingIds: idKey.split(",") });
    if (!json.ok) {
      setError(String(json.error));
      setState("error");
      return;
    }
    setChecks(Object.fromEntries((json.checks as Check[]).map((check) => [`${check.meeting_id}|${check.payer_key}`, check])));
    setState("ready");
  }, [idKey]);

  useEffect(() => {
    setState("loading");
    void load();
  }, [load]);

  const people = useMemo(
    () =>
      rows
        .map((row) => {
          const parts = mine
            .filter((meeting) => (row.parts[meeting.id] ?? 0) > 0)
            .map((meeting) => {
              const amount = row.parts[meeting.id];
              const check = checks[`${meeting.id}|${row.key}`];
              const confirmed = check ? Number(check.amount) : 0;
              // 확인 뒤 비용이 바뀌면: 늘었으면 차액이 남고, 줄었으면 더 받은 금액
              return { meeting, amount, check, left: Math.max(0, amount - confirmed), over: check ? Math.max(0, confirmed - amount) : 0 };
            });
          const total = parts.reduce((sum, part) => sum + part.amount, 0);
          const left = parts.reduce((sum, part) => sum + part.left, 0);
          return { ...row, parts, total, left };
        })
        .filter((person) => person.parts.length > 0)
        .sort((a, b) => Number(a.left === 0) - Number(b.left === 0) || a.name.localeCompare(b.name, "ko")),
    [rows, mine, checks],
  );

  if (mine.length === 0) return null;

  const done = people.filter((person) => person.left === 0).length;
  const totalLeft = people.reduce((sum, person) => sum + person.left, 0);
  const totalAll = people.reduce((sum, person) => sum + person.total, 0);

  async function save(items: { meetingId: string; key: string; amount: number }[], paid: boolean) {
    if (busy || items.length === 0) return;
    setBusy(true);
    const json = await call({ action: "set", items, paid });
    if (!json.ok) notify(`입금 확인 저장 실패: ${json.error}`);
    await load();
    setBusy(false);
  }

  async function copyUnpaid() {
    const unpaid = people.filter((person) => person.left > 0);
    if (unpaid.length === 0) return notify("모두 입금 확인됐어요 🎉");
    const text = [
      "💰 벙비 입금 확인 부탁드려요",
      ...mine.map((meeting) => `${meeting.label ? `${meeting.label} ` : ""}${meeting.title}`),
      "━━━━━━━━━━━━━━",
      ...unpaid.map((person) => {
        const open = person.parts.filter((part) => part.left > 0);
        const detail = mine.length > 1 ? ` (${open.map((part) => `${part.meeting.label} ${won(part.left)}`).join(" + ")})` : "";
        return `• ${person.name}${person.guest ? "(게스트)" : ""} : ${won(person.left)}${detail}`;
      }),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      notify("미입금 목록을 복사했어요.");
    } catch {
      notify("복사에 실패했어요. 다시 해 주세요.");
    }
  }

  return (
    <div className="payCheck">
      <div className="payCheckHead">
        <strong>💰 입금 확인</strong>
        {state === "ready" && (
          <span>
            {done}/{people.length}명 완료 · 남은 금액 <b>{won(totalLeft)}</b> / {won(totalAll)}
          </span>
        )}
      </div>
      {mine.length < meetings.length && <p className="payeeHint">권한이 있는 모임만 보입니다. ({mine.map((meeting) => meeting.label || meeting.title).join(", ")})</p>}
      {state === "loading" && <p className="payeeHint">불러오는 중…</p>}
      {state === "error" && (
        <p className="payeeHint">
          {error} <button type="button" className="smallButton ghost" onClick={() => void load()}>다시</button>
        </p>
      )}
      {state === "ready" && (
        <>
          <div className="payCheckTools">
            <label>
              <input type="checkbox" checked={unpaidOnly} onChange={(event) => setUnpaidOnly(event.target.checked)} /> 미입금만 보기
            </label>
            <button type="button" className="smallButton ghost" onClick={() => void copyUnpaid()}>📋 미입금 목록 복사</button>
          </div>
          {people.length === 0 && <p className="payeeHint">입금받을 금액이 없습니다.</p>}
          {people
            .filter((person) => !unpaidOnly || person.left > 0)
            .map((person) => {
              const paidAll = person.left === 0;
              const single = person.parts.length === 1 ? person.parts[0] : null;
              return (
                <div className={`payCheckRow ${paidAll ? "paid" : ""}`} key={person.key}>
                  <div className="payCheckMain">
                    <span>
                      {paidAll ? "✅" : "⬜"} <strong>{person.name}</strong>
                      {person.guest ? " (게스트)" : ""}
                    </span>
                    <span className="payCheckAmount">
                      {won(person.total)}
                      {!paidAll && person.left !== person.total ? <small>남음 {won(person.left)}</small> : null}
                    </span>
                    <button
                      type="button"
                      className={paidAll ? "smallButton ghost" : "smallButton"}
                      disabled={busy}
                      onClick={() => {
                        if (paidAll && !window.confirm(`${person.name}님의 입금 확인을 취소할까요?`)) return;
                        const target = paidAll ? person.parts : person.parts.filter((part) => part.left > 0);
                        void save(target.map((part) => ({ meetingId: part.meeting.id, key: person.key, amount: part.amount })), !paidAll);
                      }}
                    >
                      {paidAll ? "취소" : person.parts.length > 1 ? "전체 확인" : "입금 확인"}
                    </button>
                  </div>
                  {person.parts.length > 1 && (
                    <div className="payCheckParts">
                      {person.parts.map((part) => (
                        <button
                          type="button"
                          key={part.meeting.id}
                          className={part.left === 0 ? "on" : ""}
                          aria-pressed={part.left === 0}
                          disabled={busy}
                          title={part.meeting.title}
                          onClick={() => void save([{ meetingId: part.meeting.id, key: person.key, amount: part.amount }], part.left > 0)}
                        >
                          {part.left === 0 ? "✅" : "⬜"} {part.meeting.label} {won(part.amount)}
                          {part.check && part.left > 0 ? ` · 차액 ${won(part.left)}` : ""}
                          {part.over > 0 ? ` · ${won(part.over)} 더 받음` : ""}
                        </button>
                      ))}
                    </div>
                  )}
                  {single?.check && (
                    <small className="payCheckNote">
                      {day(single.check.confirmed_at)} {single.check.confirmed_name} 확인
                      {single.left > 0 ? ` · 비용이 바뀌어 차액 ${won(single.left)}` : ""}
                      {single.over > 0 ? ` · ${won(single.over)} 더 받음` : ""}
                    </small>
                  )}
                </div>
              );
            })}
        </>
      )}
    </div>
  );
}

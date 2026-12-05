"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";

/*
 * 💰 입금 확인 (일반 정산 · 통합 정산 공용)
 *  · 저장 단위는 모임 × 사람. 통합 정산에서 '전체 확인'을 누르면 그 사람의 모임별 줄이 한꺼번에 저장된다
 *  · 볼 수 있는 사람(운영진 · 벙주 · 입금받는 사람)에게만 그린다
 *  · 🔔 미입금 태그 알림: 봇이 본방에 아직 확인 안 된 사람만 태그해 올린다 (누를 때만)
 *  · 🔁 차액 알림: 입금 확인 뒤 금액이 바뀐 사람(추가 입금 · 환불)만 태그해 올린다. 참석에서 빠진 사람은 전액 환불로 남는다
 */

export type PayMeeting = { id: string; label: string; title: string; canCheck: boolean; payeeKey: string };
export type PayRow = { key: string; name: string; guest: boolean; parts: Record<string, number> };
type Check = { meeting_id: string; payer_key: string; amount: number | string; confirmed_name: string | null; confirmed_at: string };

const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
const day = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", timeZone: "Asia/Seoul" });

async function call(body: Record<string, unknown>, url = "/api/settlement-paid") {
  const { data } = await supabase.auth.getSession();
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(body),
  })
    .then((response) => response.json())
    .catch(() => ({ ok: false, error: "응답 오류" }));
}

// 정렬 · 완료 판정: 0 낼 돈이 남음 · 1 돌려줄 돈이 있음 · 2 완료
const rank = (person: { left: number; over: number }) => (person.left > 0 ? 0 : person.over > 0 ? 1 : 2);

export default function SettlementPayments({ meetings, rows, notify }: { meetings: PayMeeting[]; rows: PayRow[]; notify: (message: string) => void }) {
  const mine = useMemo(() => meetings.filter((meeting) => meeting.canCheck), [meetings]);
  const idKey = mine.map((meeting) => meeting.id).join(",");
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    if (!idKey) return;
    const json = await call({ action: "list", meetingIds: idKey.split(",") });
    if (!json.ok) {
      setError(String(json.error));
      setState("error");
      return;
    }
    setChecks(Object.fromEntries((json.checks as Check[]).map((check) => [`${check.meeting_id}|${check.payer_key}`, check])));
    setNames((json.names ?? {}) as Record<string, string>);
    setState("ready");
  }, [idKey]);

  useEffect(() => {
    setState("loading");
    void load();
  }, [load]);

  const people = useMemo(() => {
    // 입금 확인 뒤 참석에서 빠진 사람은 정산 줄이 없으므로 확인 기록에서 되살린다 (낼 돈 0원 → 환불)
    const all = new Map(rows.map((row) => [row.key, row]));
    for (const check of Object.values(checks)) {
      if (all.has(check.payer_key)) continue;
      const guest = check.payer_key.startsWith("g:");
      all.set(check.payer_key, { key: check.payer_key, name: guest ? check.payer_key.slice(2) : names[check.payer_key] ?? "(알 수 없음)", guest, parts: {} });
    }
    return [...all.values()]
      .map((row) => {
        const parts = mine
          .filter((meeting) => meeting.payeeKey !== row.key && ((row.parts[meeting.id] ?? 0) > 0 || checks[`${meeting.id}|${row.key}`]))
          .map((meeting) => {
            const amount = row.parts[meeting.id] ?? 0;
            const check = checks[`${meeting.id}|${row.key}`];
            const confirmed = check ? Number(check.amount) : 0;
            // 확인 뒤 비용이 바뀌면: 늘었으면 차액이 남고, 줄었으면 더 받은 금액
            return { meeting, amount, check, left: Math.max(0, amount - confirmed), over: check ? Math.max(0, confirmed - amount) : 0 };
          });
        const total = parts.reduce((sum, part) => sum + part.amount, 0);
        const left = parts.reduce((sum, part) => sum + part.left, 0);
        const over = parts.reduce((sum, part) => sum + part.over, 0);
        const changed = parts.some((part) => part.check && (part.left > 0 || part.over > 0));
        return { ...row, parts, total, left, over, changed };
      })
      .filter((person) => person.parts.length > 0)
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "ko"));
  }, [rows, mine, checks, names]);

  if (mine.length === 0) return null;

  const done = people.filter((person) => rank(person) === 2).length;
  const changed = people.filter((person) => person.changed);
  const totalOver = people.reduce((sum, person) => sum + person.over, 0);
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

  // 환불 완료: 확인 금액을 지금 부담금으로 맞춘다 (참석에서 빠져 0원이면 기록을 지운다)
  async function refunded(key: string, parts: { meeting: PayMeeting; amount: number }[]) {
    if (busy) return;
    setBusy(true);
    for (const paid of [true, false]) {
      const items = parts.filter((part) => part.amount > 0 === paid).map((part) => ({ meetingId: part.meeting.id, key, amount: part.amount }));
      if (items.length === 0) continue;
      const json = await call({ action: "set", items, paid });
      if (!json.ok) notify(`환불 처리 저장 실패: ${json.error}`);
    }
    await load();
    setBusy(false);
  }

  async function remind(kind: "unpaid" | "diff") {
    if (sending || busy) return;
    const targets = kind === "diff" ? changed : people.filter((person) => person.left > 0);
    if (targets.length === 0) return notify(kind === "diff" ? "차액이 없어요." : "모두 입금 확인됐어요 🎉");
    const list = targets
      .map((person) => {
        if (kind !== "diff") return person.name;
        const add = person.parts.reduce((sum, part) => sum + (part.check ? part.left : 0), 0);
        return `${person.name} ${[add > 0 ? `추가 ${won(add)}` : "", person.over > 0 ? `환불 ${won(person.over)}` : ""].filter(Boolean).join(" / ")}`;
      })
      .join(kind === "diff" ? "\n" : ", ");
    const what = kind === "diff" ? "차액이 생긴" : "미입금";
    if (!window.confirm(`봇이 단톡방(강서2026)에 ${what} ${targets.length}명만 태그해 알립니다.\n\n${list}\n\n보낼까요?`)) return;
    setSending(true);
    try {
      const url = "/api/settlement-send";
      const json = await call({ action: "send", kind, meetingIds: idKey.split(",") }, url);
      if (!json.ok) return notify(`알림 실패: ${json.error}`);
      notify("🤖 봇에게 보냈어요. 몇 초 안에 단톡방에 올라갑니다…");
      for (let i = 0; i < 20; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const status = await call({ action: "status", id: json.id }, url);
        if (status.ok && status.result) return notify(String(status.result));
      }
      notify("봇이 아직 보내지 못했어요. 잠시 뒤 단톡방을 확인해 주세요.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="payCheck">
      <div className="payCheckHead">
        <strong>💰 입금 확인</strong>
        {state === "ready" && (
          <span>
            {done}/{people.length}명 완료 · 남은 금액 <b>{won(totalLeft)}</b> / {won(totalAll)}
            {totalOver > 0 ? ` · 환불 ${won(totalOver)}` : ""}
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
              <input type="checkbox" checked={unpaidOnly} onChange={(event) => setUnpaidOnly(event.target.checked)} /> 미완료만
            </label>
            <button type="button" onClick={() => void copyUnpaid()}>📋 복사</button>
            {changed.length > 0 && (
              <button type="button" className="diff" disabled={sending} onClick={() => void remind("diff")}>
                🔁 차액 알림 ({changed.length})
              </button>
            )}
            <button type="button" className="remind" disabled={sending || totalLeft === 0} onClick={() => void remind("unpaid")}>
              {sending ? "🤖 보내는 중…" : "🔔 미입금 태그 알림"}
            </button>
          </div>
          {people.length === 0 && <p className="payeeHint">입금받을 금액이 없습니다.</p>}
          <div className="payCheckList">
            {people
              .filter((person) => !unpaidOnly || rank(person) < 2)
              .map((person) => {
                const refund = person.left === 0 && person.over > 0;
                const paidAll = person.left === 0 && !refund;
                const single = person.parts.length === 1 ? person.parts[0] : null;
                const note = [
                  single?.check ? `${day(single.check.confirmed_at)} ${single.check.confirmed_name ?? ""} 확인` : "",
                  !paidAll && person.left !== person.total ? `남음 ${won(person.left)}` : "",
                  single && single.over > 0 ? `환불 ${won(single.over)}` : "",
                  person.total === 0 ? "참석에서 빠짐" : "",
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <div className={`payCheckRow ${paidAll ? "paid" : refund ? "refund" : ""}`} key={person.key}>
                    <div className="payCheckMain">
                      <span className="payCheckName">
                        <strong>
                          {paidAll ? "✅ " : ""}
                          {person.name}
                          {person.guest ? <em>게스트</em> : null}
                        </strong>
                        {note && <small>{note}</small>}
                      </span>
                      <span className="payCheckAmount">{won(person.total)}</span>
                      <button
                        type="button"
                        className={paidAll ? "payCheckBtn undo" : "payCheckBtn"}
                        disabled={busy}
                        onClick={() => {
                          if (refund) {
                            if (window.confirm(`${person.name}님께 ${won(person.over)} 돌려드렸나요?`)) void refunded(person.key, person.parts.filter((part) => part.over > 0));
                            return;
                          }
                          if (paidAll && !window.confirm(`${person.name}님의 입금 확인을 취소할까요?`)) return;
                          const target = paidAll ? person.parts : person.parts.filter((part) => part.left > 0);
                          void save(target.map((part) => ({ meetingId: part.meeting.id, key: person.key, amount: part.amount })), !paidAll);
                        }}
                      >
                        {refund ? "환불 완료" : paidAll ? "취소" : single ? "확인" : "전체"}
                      </button>
                    </div>
                    {!single && (
                      <div className="payCheckParts">
                        {person.parts.map((part) => (
                          <button
                            type="button"
                            key={part.meeting.id}
                            className={part.over > 0 ? "refund" : part.left === 0 ? "on" : ""}
                            aria-pressed={part.left === 0}
                            disabled={busy}
                            title={part.meeting.title}
                            onClick={() => {
                              if (part.over > 0) {
                                if (window.confirm(`${person.name}님께 ${won(part.over)} 돌려드렸나요?`)) void refunded(person.key, [part]);
                                return;
                              }
                              void save([{ meetingId: part.meeting.id, key: person.key, amount: part.amount }], part.left > 0);
                            }}
                          >
                            {part.over > 0 ? "↩️" : part.left === 0 ? "✅" : "⬜"} {part.meeting.label} {won(part.amount)}
                            {part.check && part.left > 0 ? ` · 차액 ${won(part.left)}` : ""}
                            {part.over > 0 ? ` · 환불 ${won(part.over)}` : ""}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </>
      )}
    </div>
  );
}

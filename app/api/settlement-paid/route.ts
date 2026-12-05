import { NextResponse } from "next/server";
import { getServerAdmin } from "../../../lib/server-admin";
import { fail, isAdminMember, loadMember, requireMemberId } from "../../../lib/gameServer";

/*
 * 💰 정산 입금 확인
 *  · list { meetingIds }                         → 확인된 목록 (+ 회원 이름: 확인 뒤 참석에서 빠진 사람 표시용)
 *  · set  { items: [{ meetingId, key, amount }], paid } → 확인(paid=true) 또는 해제(false)
 *  · 운영진, 그 모임의 벙주(👑), 입금받는 사람만 (일반 회원에게는 보여 주지 않는다)
 *    요청에 섞인 모임 가운데 권한이 없는 모임은 목록에서 빼고, 저장 요청은 거절한다
 */

const MISSING = "입금 확인 설정이 아직 안 됐어요. (운영진: SQL 실행 필요 · 20261205_meeting_payment_checks.sql)";
const UUID = /^[0-9a-f-]{36}$/i;
const MAX_MEETINGS = 62; // 한 달에 고를 수 있는 모임 수보다 넉넉하게
const MAX_ITEMS = 500;
const missing = (message: string) => (/meeting_payment_checks/.test(message) ? MISSING : message);

export async function POST(request: Request) {
  const admin = getServerAdmin();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "list");

  const auth = await requireMemberId(request, admin);
  if ("error" in auth) return fail(auth.error, auth.status);
  const member = await loadMember(admin, auth.memberId);
  if ("error" in member) return fail(member.error, member.status);

  const items = (Array.isArray(body.items) ? body.items : []) as { meetingId?: unknown; key?: unknown; amount?: unknown }[];
  const rawIds = action === "set" ? items.map((item) => item?.meetingId) : Array.isArray(body.meetingIds) ? body.meetingIds : [];
  const ids = Array.from(new Set(rawIds.map(String))).filter((id) => UUID.test(id));
  if (ids.length === 0) return fail("모임을 골라 주세요.");
  if (ids.length > MAX_MEETINGS) return fail("모임이 너무 많아요.");

  let allowed = ids;
  if (!(await isAdminMember(admin, member.id))) {
    // pay_to 칸이 아직 없는 DB 면 벙주만
    let { data, error } = await admin.from("meetings").select("id,host_member,pay_to").in("id", ids);
    if (error) ({ data, error } = (await admin.from("meetings").select("id,host_member").in("id", ids)) as never);
    if (error) return fail(error.message);
    allowed = ((data ?? []) as { id: string; host_member?: string | null; pay_to?: string | null }[])
      .filter((row) => row.host_member === member.id || row.pay_to === member.id)
      .map((row) => row.id);
  }
  if (allowed.length === 0) return fail("운영진, 벙주(👑), 입금받는 사람만 볼 수 있어요.", 403);

  if (action === "list") {
    const { data, error } = await admin
      .from("meeting_payment_checks")
      .select("meeting_id,payer_key,amount,confirmed_name,confirmed_at")
      .in("meeting_id", allowed);
    if (error) return fail(missing(error.message));
    const memberIds = Array.from(new Set((data ?? []).map((row) => String(row.payer_key)).filter((key) => key.startsWith("m:")).map((key) => key.slice(2))));
    let names: Record<string, string> = {};
    if (memberIds.length) {
      const { data: found, error: nameError } = await admin.from("members").select("id,name").in("id", memberIds);
      if (nameError) return fail(nameError.message);
      names = Object.fromEntries((found ?? []).map((row) => [`m:${row.id}`, String(row.name)]));
    }
    return NextResponse.json({ ok: true, meetingIds: allowed, checks: data ?? [], names });
  }

  if (action !== "set") return fail("알 수 없는 요청입니다.");
  if (allowed.length !== ids.length) return fail("체크할 권한이 없는 모임이 섞여 있어요.", 403);
  if (items.length === 0 || items.length > MAX_ITEMS) return fail("체크할 항목이 올바르지 않아요.");
  const clean = items.map((item) => ({ meetingId: String(item.meetingId), key: String(item.key ?? ""), amount: Math.round(Number(item.amount)) }));
  if (clean.some((item) => !/^[mg]:.{1,80}$/.test(item.key) || !Number.isFinite(item.amount) || item.amount < 0)) return fail("체크할 항목이 올바르지 않아요.");

  if (body.paid === false) {
    for (const item of clean) {
      const { error } = await admin.from("meeting_payment_checks").delete().eq("meeting_id", item.meetingId).eq("payer_key", item.key);
      if (error) return fail(missing(error.message));
    }
  } else {
    const now = new Date().toISOString();
    const { error } = await admin.from("meeting_payment_checks").upsert(
      clean.map((item) => ({ meeting_id: item.meetingId, payer_key: item.key, amount: item.amount, confirmed_by: member.id, confirmed_name: member.name, confirmed_at: now })),
      { onConflict: "meeting_id,payer_key" },
    );
    if (error) return fail(missing(error.message));
  }
  return NextResponse.json({ ok: true });
}

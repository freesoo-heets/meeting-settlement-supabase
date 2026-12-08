import { NextResponse } from "next/server";
import { getServerAdmin } from "../../../lib/server-admin";
import { fail, requireMemberId, loadMember } from "../../../lib/gameServer";

export async function POST(request: Request) {
  const admin = getServerAdmin();
  const auth = await requireMemberId(request, admin);
  if ("error" in auth) return fail(auth.error, auth.status);
  const actor = await loadMember(admin, auth.memberId);
  if ("error" in actor) return fail(actor.error, actor.status);
  const token = (request.headers.get("authorization") ?? "").slice(7).trim();
  const {data: userData} = await admin.auth.getUser(token);
  const uid = userData.user?.id;
  if (!uid) return fail("로그인이 필요합니다.",401);
  const {data: profile} = await admin.from("profiles").select("role").eq("id",uid).maybeSingle();
  const {data: verified} = await admin.from("jjinchin_feedback_verified_bot_admins").select("profile_id").eq("profile_id",uid).maybeSingle();
  const operator = Boolean(verified && ["owner","admin"].includes(profile?.role ?? ""));
  const body = await request.json().catch(()=>null);
  if (!body || typeof body !== "object") return fail("잘못된 요청입니다.");
  const action = String(body.action ?? "");
  if (action === "mine") {
    const {data,error} = await admin.from("member_warnings").select("id,reason,issued_at,revoked_at,revoke_reason").eq("member_id",actor.id).order("id",{ascending:false});
    return error ? fail("경고 조회 실패",500) : NextResponse.json({ok:true,rows:data ?? []});
  }
  if (!operator) return fail("인증된 운영진만 이용할 수 있습니다.",403);
  if (action === "list") {
    const [members,warnings] = await Promise.all([
      admin.from("members").select("id,name,active").order("name"),
      admin.from("member_warnings").select("*").order("id",{ascending:false}).limit(1000)
    ]);
    if(members.error || warnings.error) return fail("경고 조회 실패",500);
    return NextResponse.json({ok:true,members:members.data,rows:warnings.data,possiblyTruncated:(warnings.data?.length ?? 0)>=1000});
  }
  if (!["issue","revoke","reset"].includes(action)) return fail("알 수 없는 요청입니다.");
  if(action==="reset" && profile?.role!=="owner") return fail("방장만 초기화할 수 있습니다.",403);
  const memberId=String(body.memberId ?? ""), reason=String(body.reason ?? "").trim(), requestId=String(body.requestId ?? "");
  if(!/^[0-9a-f-]{36}$/i.test(memberId) || !reason || reason.length>500 || !/^[0-9a-f-]{36}$/i.test(requestId)) return fail("회원, 사유 및 요청 번호를 확인해주세요.");
  const warningId=action==="revoke"?Number(body.warningId):null;
  if(action==="revoke" && (!Number.isSafeInteger(warningId) || Number(warningId)<1)) return fail("경고 번호를 확인해주세요.");
  const {data,error}=await admin.rpc("member_warning_change",{p_member:memberId,p_action:action,p_reason:reason,p_actor:actor.name+" ("+uid+")",p_source:"web",p_request:"web:"+uid+":"+requestId,p_warning:warningId});
  return error ? fail("경고 처리 실패: "+error.message,409) : NextResponse.json({ok:true,result:data});
}

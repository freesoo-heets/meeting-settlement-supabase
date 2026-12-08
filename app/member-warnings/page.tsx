"use client";
import {useEffect,useState,useCallback} from "react";
import {supabase} from "../../lib/supabase";
type Member={id:string;name:string;active:boolean};
type Warning={id:number;member_id?:string;reason:string;issued_at:string;issued_by?:string;revoked_at:string|null;revoke_reason?:string|null};
async function call(body:Record<string,unknown>){
 const {data}=await supabase.auth.getSession();
 if(!data.session) throw new Error("로그인이 필요합니다.");
 const res=await fetch("/api/member-warnings",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+data.session.access_token},body:JSON.stringify(body)});
 const result=await res.json();
 if(!res.ok||!result.ok) throw new Error(result.error||"요청 실패");
 return result;
}
export default function MemberWarnings(){
 const [members,setMembers]=useState<Member[]>([]),[rows,setRows]=useState<Warning[]>([]),[operator,setOperator]=useState(false),[error,setError]=useState(""),[busy,setBusy]=useState(false),[target,setTarget]=useState(""),[reason,setReason]=useState(""),[search,setSearch]=useState(""),[truncated,setTruncated]=useState(false);
 const load=useCallback(async()=>{
 try{
 const v=await call({action:"list"});setOperator(true);setMembers(v.members);setRows(v.rows);setTruncated(v.possiblyTruncated);
 }catch{
 setOperator(false);setMembers([]);setRows([]);
 try{const v=await call({action:"mine"});setRows(v.rows);}catch(e){setError(String(e));}
 }
 },[]);
 useEffect(()=>{void load()},[load]);
 async function change(action:string,memberId:string,warningId?:number){
 if(busy||!reason.trim()||!memberId)return;
 if(!window.confirm("경고 기록을 변경할까요?"))return;
 setBusy(true);setError("");
 try{await call({action,memberId,reason,warningId,requestId:crypto.randomUUID()});setReason("");await load();}
 catch(e){setError(String(e));}finally{setBusy(false);}
 }
 const count=(id:string)=>rows.filter(w=>w.member_id===id&&!w.revoked_at).length;
 const history=(items:Warning[])=>items.map(w=><div key={w.id} style={{borderTop:"1px solid #8885",padding:"12px 0",overflowWrap:"anywhere"}}><strong>W-{w.id} · {w.revoked_at?"회수":"유효"}</strong><p>{w.reason}</p><small>{new Date(w.issued_at).toLocaleString("ko-KR")} {w.issued_by||""}</small>{w.revoked_at&&<p>회수 사유: {w.revoke_reason}</p>}{operator&&!w.revoked_at&&w.member_id&&<button disabled={busy||!reason.trim()} onClick={()=>void change("revoke",w.member_id!,w.id)}>회수</button>}</div>);
 return <main style={{maxWidth:720,margin:"auto",padding:20,lineHeight:1.6,color:"inherit"}}><a href="/">← 모임페이지</a><h1>찐친방 경고관리</h1><p>운영규정 경고 3회 이상은 강퇴 검토 대상입니다. 자동 강퇴는 하지 않습니다.</p>{error&&<p role="alert">{error}</p>}{operator?<><p>유효 경고 회원 {members.filter(m=>count(m.id)>0).length}명 · 강퇴대상 {members.filter(m=>count(m.id)>=3).length}명</p>{truncated&&<p role="alert">조회 한도 도달: 전체 건수와 이력을 확정할 수 없습니다.</p>}<label>회원 검색 <input value={search} onChange={e=>setSearch(e.target.value)}/></label><div><label>대상 회원 <select value={target} onChange={e=>setTarget(e.target.value)}><option value="">선택</option>{members.filter(m=>m.active).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label></div><label>처리 사유 <textarea style={{display:"block",width:"100%"}} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={busy||!target||!reason.trim()} onClick={()=>void change("issue",target)}>경고 부여</button>{members.filter(m=>m.name.includes(search)&&count(m.id)>0||m.name.includes(search)&&rows.some(w=>w.member_id===m.id)).sort((a,b)=>count(b.id)-count(a.id)).map(m=><details key={m.id} style={{marginTop:12,border:"1px solid #8885",padding:12,borderRadius:8}}><summary>{m.name} · {count(m.id)}회 {count(m.id)>=3?"🚨 강퇴대상":""}</summary>{history(rows.filter(w=>w.member_id===m.id))}<button disabled={busy||!reason.trim()||count(m.id)===0} onClick={()=>void change("reset",m.id)}>전체 초기화 (방장)</button></details>)}</>:<><h2>내 경고 {rows.filter(w=>!w.revoked_at).length}회</h2>{history(rows)}</>}</main>
}

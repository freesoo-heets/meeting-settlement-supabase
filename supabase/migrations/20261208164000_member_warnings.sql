begin;
create table public.member_warnings (
 id bigint generated always as identity primary key,
 member_id uuid not null references public.members(id) on delete restrict,
 reason text not null check (length(btrim(reason)) between 1 and 500),
 issued_by text not null,
 issued_at timestamptz not null default now(),
 source text not null check (source in ('bot','web')),
 request_id text not null unique,
 revoked_at timestamptz,
 revoked_by text,
 revoke_reason text
);
create index member_warnings_member_idx on public.member_warnings(member_id,issued_at desc);
create table public.member_warning_audit_logs (
 id bigint generated always as identity primary key,
 member_id uuid not null references public.members(id) on delete restrict,
 action text not null check(action in ('issue','revoke','reset')),
 actor text not null, reason text not null, request_id text not null unique,
 result jsonb not null, created_at timestamptz not null default now()
);
create table public.member_warning_outbox (
 id bigint generated always as identity primary key,
 audit_id bigint not null unique references public.member_warning_audit_logs(id),
 payload jsonb not null, created_at timestamptz not null default now(),
 delivered_at timestamptz
);
alter table public.member_warnings enable row level security;
alter table public.member_warning_audit_logs enable row level security;
alter table public.member_warning_outbox enable row level security;
revoke all on public.member_warnings, public.member_warning_audit_logs, public.member_warning_outbox from public, anon, authenticated;
grant select,insert,update on public.member_warnings, public.member_warning_audit_logs, public.member_warning_outbox to service_role;
grant usage,select on sequence public.member_warnings_id_seq, public.member_warning_audit_logs_id_seq, public.member_warning_outbox_id_seq to service_role;
create function public.member_warning_change(p_member uuid,p_action text,p_reason text,p_actor text,p_source text,p_request text,p_warning bigint default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare n_before integer; n_after integer; w bigint; a bigint; result_json jsonb; old_result jsonb; m_name text; old_member uuid; old_action text;
begin
 if p_action not in ('issue','revoke','reset') or p_source not in ('web','bot') or coalesce(length(btrim(p_reason)),0) not between 1 and 500 or coalesce(length(btrim(p_actor)),0)=0 or coalesce(length(p_request),0) not between 1 and 200 then raise exception 'invalid warning request'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request, 1));
 select result,member_id,action into old_result,old_member,old_action from public.member_warning_audit_logs where request_id=p_request;
 if found then
   if old_member<>p_member or old_action<>p_action then raise exception 'request conflict'; end if;
   return old_result;
 end if;
 select name into m_name from public.members where id=p_member and (p_action<>'issue' or active) for update;
 if not found then raise exception 'member not found or inactive'; end if;
 select count(*) into n_before from public.member_warnings where member_id=p_member and revoked_at is null;
 if p_action='issue' then
 insert into public.member_warnings(member_id,reason,issued_by,source,request_id) values(p_member,btrim(p_reason),p_actor,p_source,p_request) returning id into w;
 elsif p_action='revoke' then
 update public.member_warnings set revoked_at=now(),revoked_by=p_actor,revoke_reason=btrim(p_reason) where member_id=p_member and id=p_warning and revoked_at is null returning id into w;
 if not found then raise exception 'active warning not found'; end if;
 else
 if n_before=0 then raise exception 'no active warnings'; end if;
 update public.member_warnings set revoked_at=now(),revoked_by=p_actor,revoke_reason=btrim(p_reason) where member_id=p_member and revoked_at is null;
 end if;
 select count(*) into n_after from public.member_warnings where member_id=p_member and revoked_at is null;
 result_json:=jsonb_build_object('member_id',p_member,'name',m_name,'action',p_action,'warning_id',w,'before',n_before,'count',n_after,'kick_target',n_after>=3,'crossed_threshold',n_before<3 and n_after>=3,'reason',p_reason,'actor',p_actor);
 insert into public.member_warning_audit_logs(member_id,action,actor,reason,request_id,result) values(p_member,p_action,p_actor,p_reason,p_request,result_json) returning id into a;
 insert into public.member_warning_outbox(audit_id,payload) values(a,result_json);
 return result_json;
end $$;
revoke all on function public.member_warning_change(uuid,text,text,text,text,text,bigint) from public,anon,authenticated;
grant execute on function public.member_warning_change(uuid,text,text,text,text,text,bigint) to service_role;
commit;

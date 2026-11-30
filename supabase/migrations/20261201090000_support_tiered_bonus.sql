-- New awards use tiered bonus points; historical awards keep their original amount.
alter table public.monthly_support_events
  add column if not exists base_points integer,
  add column if not exists bonus_points integer not null default 0;
update public.monthly_support_events
set base_points=points_awarded
where base_points is null;
alter table public.monthly_support_events
  alter column base_points set not null;
alter table public.monthly_support_events
  drop constraint if exists monthly_support_events_points_awarded_check;
alter table public.monthly_support_events
  add constraint monthly_support_events_points_awarded_check
  check (points_awarded = base_points + bonus_points
     and base_points in (5000,7500,10000)
     and bonus_points in (0,1000,2000,3000,5000));

create or replace function public.record_monthly_support(
 p_event_key text,p_kakao_uid text,p_nickname text,p_operator text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_month text := to_char(now() at time zone 'Asia/Seoul','YYYY-MM');
 v_existing public.monthly_support_events%rowtype;
 v_count integer;
 v_base integer;
 v_bonus integer;
begin
 if p_event_key is null or length(trim(p_event_key)) < 5
 or p_kakao_uid is null or length(trim(p_kakao_uid)) < 1
 or p_nickname is null or length(trim(p_nickname)) < 1 then
   raise exception 'Invalid support event';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(
   pg_catalog.hashtextextended(v_month || ':' || p_kakao_uid,0)
 );
 select * into v_existing from public.monthly_support_events where event_key=p_event_key;
 if found then
   return jsonb_build_object('status','duplicate','count',v_existing.support_number,
     'points',v_existing.points_awarded,'base_points',v_existing.base_points,
     'bonus_points',v_existing.bonus_points,'month',v_existing.month_key);
 end if;
 -- Include hidden historical awards in the count to avoid granting rewards twice.
 select count(*) into v_count from public.monthly_support_events
 where month_key=v_month and kakao_uid=p_kakao_uid;
 v_base := case v_count when 0 then 5000 when 1 then 7500 else 10000 end;
 v_bonus := case v_count when 3 then 1000 when 4 then 2000 when 5 then 3000
   when 6 then 5000 else (case when v_count>=7 then 5000 else 0 end) end;
 insert into public.monthly_support_events(
   event_key,kakao_uid,nickname,month_key,support_number,
   base_points,bonus_points,points_awarded,operator_name
 ) values(
   p_event_key,p_kakao_uid,trim(p_nickname),v_month,v_count+1,
   v_base,v_bonus,v_base+v_bonus,p_operator
 );
 return jsonb_build_object('status','created','count',v_count+1,
   'points',v_base+v_bonus,'base_points',v_base,'bonus_points',v_bonus,
   'month',v_month);
end $$;
revoke all on function public.record_monthly_support(text,text,text,text) from public,anon,authenticated;
grant execute on function public.record_monthly_support(text,text,text,text) to service_role;

-- Preserve existing public summary RPC unchanged for old consumers.
create or replace function public.get_monthly_support_bonus_summary(p_month text)
returns table(nickname text,support_count bigint,points_total bigint,base_total bigint,bonus_total bigint)
language sql stable security definer set search_path='' as $$
  select (array_agg(e.nickname order by e.created_at desc,e.id desc))[1],
    count(*),coalesce(sum(e.points_awarded),0)::bigint,
    coalesce(sum(e.base_points),0)::bigint,
    coalesce(sum(e.bonus_points),0)::bigint
  from public.monthly_support_events e
  where e.month_key=p_month and e.deleted_at is null
    and p_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  group by e.kakao_uid
  order by count(*) desc,sum(e.points_awarded) desc
$$;
revoke all on function public.get_monthly_support_bonus_summary(text) from public,anon,authenticated;
grant execute on function public.get_monthly_support_bonus_summary(text) to anon,authenticated;

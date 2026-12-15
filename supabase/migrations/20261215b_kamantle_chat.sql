-- 카맨틀 2차: 힌트 1번 5점 · 게임 안 채팅 (여러 번 실행해도 된다)
alter table public.kamantle_plays add column if not exists hints_paid int not null default 0;  -- 봇이 점수를 뺀 힌트 수
create table if not exists public.kamantle_chat (
  id          bigint generated always as identity primary key,
  day_no      int not null,
  member_id   uuid not null references public.members(id),
  name        text not null,
  text        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists kamantle_chat_day_idx on public.kamantle_chat (day_no, id);
alter table public.kamantle_chat enable row level security;   -- 정책 없음: 서버만
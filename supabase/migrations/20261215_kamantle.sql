-- 카맨틀 (사이트 🔤 오늘의 단어 추리) — 하루 1판, 참가 시 티켓 1장, 정답이면 100점
-- 점수·티켓은 봇이 처리한다 (kamantle_bridge.py):
--   참가(escrow) → 봇이 티켓 1장(없으면 50점 자동구매) 차감 → playing
--   끝나면(won · lost) 봇이 보상 지급 (settle_state done)
-- 여러 번 실행해도 된다.
create table if not exists public.kamantle_plays (
  id            uuid primary key default gen_random_uuid(),
  member_id     uuid not null references public.members(id),
  name          text not null,
  uid           text not null,
  day_no        int not null,
  status        text not null default 'escrow' check (status in ('escrow', 'playing', 'won', 'lost', 'rejected')),
  escrow_state  text not null default 'requested' check (escrow_state in ('requested', 'locked', 'failed')),
  reject_reason text,
  auto_bought   boolean not null default false,
  guesses       jsonb not null default '[]'::jsonb,   -- [{word, sim, rank, hint?, correct?}]
  tries         int not null default 0,
  hints         int not null default 0,
  reward        int not null default 0,
  settle_state  text not null default 'none' check (settle_state in ('none', 'done')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  finished_at   timestamptz
);
create unique index if not exists kamantle_plays_day_idx on public.kamantle_plays (member_id, day_no) where status <> 'rejected';
create index if not exists kamantle_plays_status_idx on public.kamantle_plays (status, created_at desc);
alter table public.kamantle_plays enable row level security;   -- 정책 없음: 서버 · 봇만

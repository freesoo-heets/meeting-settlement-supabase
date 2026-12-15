-- 카맨틀 3차: 첫 문제를 맞힌 뒤 이어하기 (사람마다 다른 정답 · 티켓 · 보상 없음)
alter table public.kamantle_plays add column if not exists round int not null default 1;
alter table public.kamantle_plays add column if not exists answer_word text;  -- 이어하기 문제의 정답 (1번 문제는 날짜로 정함)
drop index if exists public.kamantle_plays_day_idx;
create unique index if not exists kamantle_plays_round_idx on public.kamantle_plays (member_id, day_no, round) where status <> 'rejected';
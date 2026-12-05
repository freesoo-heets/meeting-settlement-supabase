-- 💰 정산 입금 확인 (모임 × 사람)
--   payer_key: 회원은 'm:회원id', 게스트는 'g:이름'
--   amount: 확인한 때의 남은 부담금(선입금 차감 후). 뒤에 비용이 바뀌면 사이트가 차액을 보여 준다
--   행이 있으면 입금 확인, 확인을 풀면 행을 지운다
--   통합 정산도 모임마다 한 줄씩 저장하므로 하나씩 정산한 것과 같은 기록을 쓴다
-- 읽기 · 쓰기는 사이트 API(서비스 키)만. 여러 번 실행해도 된다.
create table if not exists public.meeting_payment_checks (
  meeting_id      uuid not null references public.meetings(id) on delete cascade,
  payer_key       text not null,
  amount          numeric(12, 0) not null check (amount >= 0),
  confirmed_by    uuid references public.members(id) on delete set null,
  confirmed_name  text,
  confirmed_at    timestamptz not null default now(),
  primary key (meeting_id, payer_key)
);
alter table public.meeting_payment_checks enable row level security;   -- 정책 없음: 서버만

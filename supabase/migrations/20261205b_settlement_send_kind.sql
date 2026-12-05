-- 🔔 미입금 태그 알림: 봇 전송 요청의 종류 ('settle' 정산 글 · 'unpaid' 미입금자 알림). 여러 번 실행해도 된다.
alter table public.settlement_sends add column if not exists kind text not null default 'settle';
notify pgrst, 'reload schema';

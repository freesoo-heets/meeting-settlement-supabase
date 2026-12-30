"use client";
import HoldemGame from "../HoldemGame";

// 홀덤 그래픽 시험용 페이지: 로그인 없이 연습판(봇 3명)만 열림. 점수·티켓과 무관.
export default function HoldemTestPage() {
  return <HoldemGame onClose={() => { window.location.href = "/"; }} myName="테스터" labs />;
}
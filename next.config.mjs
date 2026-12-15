/** @type {import('next').NextConfig} */
const nextConfig = {
  // 카맨틀 단어 데이터를 서버 함수에 함께 넣는다
  outputFileTracingIncludes: {
    "/api/kamantle": ["./lib/kamantle/**/*"],
  },
};

export default nextConfig;

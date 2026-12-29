import type { Metadata } from "next";

export const metadata: Metadata = { title: "홀덤 연습 시험", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
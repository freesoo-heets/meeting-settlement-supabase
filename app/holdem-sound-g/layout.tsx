import type { Metadata } from "next";

export const metadata: Metadata = { title: "홀덤 효과음 고르기 (제미나이)", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
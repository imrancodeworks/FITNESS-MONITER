import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Platform Control | Aimrix", robots: { index: false, follow: false } };

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-screen bg-[#101820] text-white">{children}</div>;
}

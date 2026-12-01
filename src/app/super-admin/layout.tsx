import type { ReactNode } from "react";

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-screen bg-[#101820] text-white">{children}</div>;
}

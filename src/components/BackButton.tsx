"use client";

import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

/**
 * Global in-app Back button. Uses real browser history, so a previous page comes
 * back with its URL state intact (search text, filters, page number). When the
 * page was opened directly (no history), it falls back to the dashboard.
 */
export default function BackButton({ hideOn = "/", fallback = "/", className = "text-zinc-400 hover:bg-muted border-border" }: { hideOn?: string; fallback?: string; className?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  if (pathname === hideOn) return null;
  return (
    <button
      type="button"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push(fallback);
      }}
      className={`mb-4 inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm print:hidden ${className}`}
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
    </button>
  );
}

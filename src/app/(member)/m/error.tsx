"use client";

import { useEffect } from "react";
import Link from "next/link";
import { reportUiError } from "@/backend/actions/error-report";

/** Member-app errors stay in the member app (the root error page links to the staff dashboard). */
export default function MemberError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    void reportUiError("member", error.digest ?? "unknown");
  }, [error.digest]);
  return (
    <div role="alert" className="card-surface mt-10 space-y-4 p-8 text-center">
      <h1 className="text-xl font-bold text-white">Something went wrong</h1>
      <p className="text-sm text-slate-300">Your data is safe. Try again in a moment.</p>
      {error.digest && <p className="text-xs text-slate-400">Error code: {error.digest}</p>}
      <div className="flex justify-center gap-3">
        <button type="button" onClick={reset} className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950">Try again</button>
        <Link prefetch={false} href="/m" className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-100">Member home</Link>
      </div>
    </div>
  );
}

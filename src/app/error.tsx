"use client";
import { useEffect } from "react";
import Link from "next/link";
import { reportUiError } from "@/backend/actions/error-report";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { void reportUiError("app", error.digest ?? "unknown"); }, [error.digest]);
  return <main className="flex min-h-[70vh] flex-col items-center justify-center gap-5 bg-zinc-950 px-6 text-center text-white"><div className="rounded-2xl border border-white/10 bg-white/5 p-8"><p className="text-sm font-semibold uppercase tracking-[0.2em] text-emerald-400">Fitness Monitoring</p><h1 className="mt-3 text-2xl font-semibold">We hit a snag</h1><p className="mt-2 text-sm text-zinc-400">Your data is safe. Try again or return to the dashboard.</p>{error.digest && <p className="mt-2 text-xs text-zinc-400">Error code: {error.digest}</p>}<div className="mt-6 flex justify-center gap-3"><button onClick={reset} className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950">Try again</button><Link prefetch={false} href="/" className="rounded-lg border border-white/15 px-4 py-2 text-sm">Dashboard</Link></div></div></main>;
}

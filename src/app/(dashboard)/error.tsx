"use client";
import { useEffect } from "react";
import Link from "next/link";
import { reportUiError } from "@/backend/actions/error-report";

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { void reportUiError("dashboard", error.digest ?? "unknown"); }, [error.digest]);
  return <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-6 text-center"><div className="rounded-2xl border border-border bg-card p-8"><p className="text-sm font-semibold uppercase tracking-[0.2em] text-brand-500">Fitness Monitoring</p><h1 className="mt-3 text-2xl font-semibold">This page needs a refresh</h1><p className="mt-2 text-sm text-muted-foreground">Something went wrong while loading this screen. Your gym data remains safe.</p><div className="mt-6 flex justify-center gap-3"><button onClick={reset} className="rounded-md bg-brand-500 px-4 py-2 text-sm font-medium text-white">Try again</button><Link prefetch={false} href="/" className="rounded-md border border-border px-4 py-2 text-sm">Dashboard</Link></div></div></main>;
}

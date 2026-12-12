"use client";

import Link from "next/link";
import { useState } from "react";
import BackButton from "@/frontend/components/BackButton";
import LiveRefresh from "@/frontend/components/LiveRefresh";

export function PlatformNav({ name, email }: { name: string; email: string }) {
  const [pending, setPending] = useState(false);
  async function logout() {
    if (pending) return;
    setPending(true);
    try {
      await fetch("/super-admin/api/logout", { method: "POST", cache: "no-store" });
      window.location.assign("/super-admin/login");
    } catch { setPending(false); }
  }
  return (
    <header className="border-b border-white/10 bg-[#2C3E50]">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between gap-4">
          <Link prefetch={false} href="/super-admin" className="flex items-center gap-3 font-semibold"><span className="grid size-9 place-items-center rounded-xl bg-[#FF5733] font-black">A</span><span>Platform Control</span></Link>
          <button onClick={logout} disabled={pending} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/80 hover:bg-white/10 disabled:opacity-50 lg:hidden">{pending ? "Signing out…" : "Sign out"}</button>
        </div>
        <nav aria-label="Platform navigation" className="flex flex-wrap items-center gap-2 text-sm">
          <Link prefetch={false} href="/super-admin" className="rounded-lg px-3 py-2 text-white/80 hover:bg-white/10">Overview</Link>
          <Link prefetch={false} href="/super-admin/gyms" className="rounded-lg px-3 py-2 text-white/80 hover:bg-white/10">Gyms</Link>
          <Link prefetch={false} href="/super-admin/chains" className="rounded-lg px-3 py-2 text-white/80 hover:bg-white/10">Branches</Link>
          <Link prefetch={false} href="/super-admin/demo" className="rounded-lg px-3 py-2 text-white/80 hover:bg-white/10">Demo Mode</Link>
          <Link prefetch={false} href="/super-admin/plans" className="rounded-lg px-3 py-2 text-white/80 hover:bg-white/10">Plan rules</Link>
          <Link prefetch={false} href="/super-admin/audit" className="rounded-lg px-3 py-2 text-white/80 hover:bg-white/10">Audit trail</Link>
          <Link prefetch={false} href="/super-admin/security" className="rounded-lg px-3 py-2 text-white/80 hover:bg-white/10">Security</Link>
        </nav>
        <div className="hidden items-center gap-3 lg:flex">
          <div className="text-right"><p className="text-sm font-medium">{name}</p><p className="text-xs text-white/55">{email}</p></div>
          <button onClick={logout} disabled={pending} className="rounded-lg border border-white/15 px-3 py-2 text-sm hover:bg-white/10 disabled:opacity-50">{pending ? "Signing out…" : "Sign out"}</button>
        </div>
      </div>
    </header>
  );
}

export function Panel({ children, name, email }: { children: React.ReactNode; name: string; email: string }) {
  return <><PlatformNav name={name} email={email} /><main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10"><LiveRefresh intervalMs={45_000} /><BackButton hideOn="/super-admin" fallback="/super-admin" className="border-white/20 text-white/70 hover:bg-white/10" />{children}</main></>;
}

export function MetricCard({ label, value, accent = "#DAF7A6", caption }: { label: string; value: string; accent?: string; caption?: string }) {
  return <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5 shadow-lg shadow-black/10"><p className="text-sm text-white/60">{label}</p><p className="mt-2 text-3xl font-bold" style={{ color: accent }}>{value}</p>{caption && <p className="mt-1 text-xs text-white/45">{caption}</p>}</section>;
}

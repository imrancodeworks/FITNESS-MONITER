"use client";
import { actionErrorMessage } from "@/shared/action-error";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { completeOnboardingMilestone } from "@/backend/actions/task5";

type Row = { id: string; title: string; dayNumber: number; dueDate: Date; member: { id: string; fullName: string } };

export default function OnboardingTasksWidget({ rows, page, totalPages, trainer = false }: { rows: Row[]; page: number; totalPages: number; trainer?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function complete(id: string) {
    const notes = window.prompt("Coaching note (optional)");
    if (notes === null) return; // cancelled
    setError(null);
    setBusyId(id);
    start(async () => {
      try {
        const res = await completeOnboardingMilestone(id, notes);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        router.refresh();
      } catch (err) {
        setError(actionErrorMessage(err, "Could not mark the task complete. Try again."));
      } finally {
        setBusyId(null);
      }
    });
  }

  return (
    <section className="card-surface space-y-3 p-5">
      <div className="flex justify-between">
        <h2 className="font-semibold">Onboarding tasks due</h2>
        <span className="text-xs text-zinc-500">Page {page}/{totalPages}</span>
      </div>
      {error && <p role="alert" className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500">No due onboarding tasks.</p>
      ) : (
        rows.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm">
            <span className="min-w-0">
              <Link prefetch={false} className="block truncate font-medium hover:underline" href={trainer ? `/trainer-portal/members/${r.member.id}` : `/members/${r.member.id}`}>{r.member.fullName}</Link>
              <span className="block text-xs text-zinc-500">Day {r.dayNumber} · {r.title} · due {r.dueDate.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
            </span>
            <button type="button" disabled={pending} onClick={() => complete(r.id)} className="shrink-0 rounded bg-emerald-700 px-3 py-1.5 text-xs disabled:opacity-50">
              {busyId === r.id ? "Saving…" : "Complete"}
            </button>
          </div>
        ))
      )}
      <div className="flex justify-between text-xs">
        <Link prefetch={false} aria-disabled={page <= 1} href={`?onboardingPage=${Math.max(1, page - 1)}`} className={page <= 1 ? "pointer-events-none opacity-40" : ""}>← Previous</Link>
        <Link prefetch={false} aria-disabled={page >= totalPages} href={`?onboardingPage=${Math.min(totalPages, page + 1)}`} className={page >= totalPages ? "pointer-events-none opacity-40" : ""}>Next →</Link>
      </div>
    </section>
  );
}

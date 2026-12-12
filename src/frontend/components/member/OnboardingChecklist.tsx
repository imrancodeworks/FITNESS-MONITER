"use client";
import { useState, useTransition } from "react";
import { completeOnboardingMilestone } from "@/backend/actions/task5";

export default function OnboardingChecklist({ rows }: { rows: { id: string; title: string; description: string; dueDate: Date; status: string; notes: string | null }[] }) {
  const [pending, start] = useTransition(); const [error, setError] = useState("");
  return <section className="rounded-xl border border-border bg-card p-5 space-y-3"><h3 className="font-semibold">First 30 days</h3>{rows.map((row) => <div key={row.id} className="border-t border-border pt-3"><div className="flex justify-between gap-3"><div><p className="font-medium">Day milestone · {row.title}</p><p className="text-xs text-zinc-500">{row.description}</p><p className="text-xs text-zinc-500">Due {row.dueDate.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} · {row.status}</p></div>{row.status !== "COMPLETED" && <button disabled={pending} onClick={() => { const notes = window.prompt("Short coaching note (optional)") ?? ""; start(async()=>{try{const r=await completeOnboardingMilestone(row.id, notes);if(!r.ok)setError(r.error)}catch(e){setError(e instanceof Error?e.message:"Could not save")}}) }} className="h-8 rounded bg-emerald-600 px-3 text-xs">Complete</button>}</div>{row.notes && <p className="text-xs text-cyan-300">{row.notes}</p>}</div>)}{error && <p role="alert" className="text-xs text-rose-400">{error}</p>}</section>;
}

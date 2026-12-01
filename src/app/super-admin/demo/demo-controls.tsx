"use client";

import { useState } from "react";
import type { PlanTier } from "@prisma/client";

type PreviewRole = "BRANCH_MANAGER" | "FRONT_DESK" | "TRAINER";
const tiers: Array<{ value: PlanTier; label: string }> = [
  { value: "STARTER", label: "Starter · ₹299" },
  { value: "GROWTH_PRO", label: "Growth Pro · ₹799" },
  { value: "ENTERPRISE", label: "Enterprise · ₹1,799" },
];

export function DemoControls({ gymId, tier, disabled = false }: { gymId: string | null; tier: PlanTier | null; disabled?: boolean }) {
  const [selectedTier, setSelectedTier] = useState<PlanTier>(tier ?? "ENTERPRISE");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  async function post(path: string, payload: Record<string, unknown>) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Demo control request failed.");
    return result;
  }

  async function run(action: () => Promise<unknown>) {
    if (pending) return;
    setPending(true); setMessage(""); setIsError(false);
    try { await action(); window.location.reload(); }
    catch (error) { setIsError(true); setMessage(error instanceof Error ? error.message : "Demo control request failed."); setPending(false); }
  }

  async function launch(role: PreviewRole) {
    if (!gymId || disabled || pending) return;
    setPending(true); setMessage(""); setIsError(false);
    try {
      const result = await post("/super-admin/api/demo/launch", { role });
      window.location.assign(result.destination);
    } catch (error) { setIsError(true); setMessage(error instanceof Error ? error.message : "Preview could not start."); setPending(false); }
  }

  const button = "rounded-xl bg-[#FF5733] px-4 py-2.5 text-sm font-bold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";
  return <div className="space-y-6">
    {message && <p role={isError ? "alert" : "status"} className={`rounded-xl px-4 py-3 text-sm ${isError ? "bg-[#C70039]/20 text-white" : "bg-[#DAF7A6]/10 text-[#DAF7A6]"}`}>{message}</p>}
    <section className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5">
        <h2 className="text-lg font-semibold">Live plan preview</h2>
        <p className="mt-1 text-sm text-white/55">Tier limits and operational defaults update in one database transaction.</p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="min-w-48 flex-1 space-y-1 text-xs text-white/60">Demo tier
            <select aria-label="Demo tier" value={selectedTier} onChange={(event) => setSelectedTier(event.target.value as PlanTier)} disabled={!gymId || disabled || pending} className="w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white">
              {tiers.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <button type="button" className={button} disabled={!gymId || disabled || pending} onClick={() => run(async () => { await post("/super-admin/api/demo/tier", { planTier: selectedTier }); setMessage("Demo tier switched and audited."); })}>Switch tier</button>
        </div>
      </div>
      <div className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5">
        <h2 className="text-lg font-semibold">Reset demo data</h2>
        <p className="mt-1 text-sm text-white/55">Rebuild the sample gym, members, revenue, expenses and feature data. Immutable audit history is retained.</p>
        <button type="button" className="mt-4 rounded-xl bg-[#C70039] px-4 py-2.5 text-sm font-bold text-white hover:brightness-110 disabled:opacity-50" disabled={disabled || pending} onClick={() => {
          if (!window.confirm("Reset all demo business data in aimrix-demo? Audit history will be retained.")) return;
          void run(async () => { await post("/super-admin/api/demo/reset", { confirm: true }); setMessage("Demo sandbox reset successfully."); });
        }}>{pending ? "Working…" : "Reset Demo Data"}</button>
      </div>
    </section>
    <section className="rounded-2xl border border-[#FFC300]/30 bg-[#FFC300]/5 p-5">
      <h2 className="text-lg font-semibold text-[#FFC300]">30-minute role preview</h2>
      <p className="mt-1 text-sm text-white/55">A separate gym session is created for the selected demo role. Your Super-Admin session stays in its isolated cookie.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button className={button} disabled={!gymId || disabled || pending} onClick={() => void launch("BRANCH_MANAGER")}>Launch as Branch Manager</button>
        <button className={button} disabled={!gymId || disabled || pending} onClick={() => void launch("FRONT_DESK")}>Launch as Front Desk</button>
        <button className={button} disabled={!gymId || disabled || pending} onClick={() => void launch("TRAINER")}>Launch as Trainer</button>
      </div>
    </section>
  </div>;
}

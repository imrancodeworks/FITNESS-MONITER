"use client";

import { useState, type FormEvent } from "react";
import { FEATURE_FLAGS } from "@/lib/plan-catalog";

export function GymControls({ gymId, currentTier, status }: { gymId: string; currentTier: "STARTER" | "GROWTH_PRO" | "ENTERPRISE"; status: string }) {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(false);

  async function run(action: Record<string, unknown>) {
    if (pending) return;
    setPending(true); setNotice(""); setError(false);
    try {
      const response = await fetch(`/super-admin/api/gyms/${encodeURIComponent(gymId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action), cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Action could not be completed.");
      setNotice("Change saved and recorded in the platform audit trail.");
      window.location.reload();
    } catch (reason) { setError(true); setNotice(reason instanceof Error ? reason.message : "Action could not be completed."); setPending(false); }
  }

  async function submitCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const value = new FormData(event.currentTarget).get("endsOn"); await run({ action: "extend-custom", endsOn: value });
  }
  async function submitTier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const planTier = new FormData(event.currentTarget).get("planTier"); await run({ action: "tier", planTier });
  }
  async function submitReason(event: FormEvent<HTMLFormElement>, action: "suspend" | "reactivate") {
    event.preventDefault(); const reason = new FormData(event.currentTarget).get("reason"); await run({ action, reason });
  }
  async function submitOverride(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget); const value = String(data.get("enabled"));
    await run({ action: "override", featureKey: data.get("featureKey"), enabled: value === "inherit" ? null : value === "true" });
  }

  const input = "w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white outline-none focus:border-[#FFC300]";
  const button = "rounded-lg bg-[#FF5733] px-4 py-2.5 text-sm font-semibold disabled:opacity-50";
  return <section className="mt-8 rounded-2xl border border-white/10 bg-[#2C3E50] p-5 sm:p-6">
    <h2 className="text-lg font-semibold">Subscription controls</h2>
    <p className="mt-1 text-sm text-white/50">Every change is recorded in the append-only platform audit trail.</p>
    {notice && <p role={error ? "alert" : "status"} className={`mt-4 rounded-lg px-3 py-2 text-sm ${error ? "bg-[#C70039]/20 text-white" : "bg-[#DAF7A6]/10 text-[#DAF7A6]"}`}>{notice}</p>}
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">Extend subscription</h3><div className="mt-3 flex flex-wrap gap-2">{([30, 90, 365] as const).map((days) => <button key={days} disabled={pending} onClick={() => run({ action: "extend", days })} className={button}>+{days} days</button>)}</div><form onSubmit={submitCustom} className="mt-4 flex flex-wrap items-end gap-2"><label className="min-w-44 flex-1 space-y-1 text-xs text-white/55">Custom end date (IST)<input name="endsOn" type="date" required className={input} /></label><button disabled={pending} className="rounded-lg border border-white/20 px-4 py-2.5 text-sm disabled:opacity-50">Set date</button></form></div>
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">Change tier</h3><form onSubmit={submitTier} className="mt-3 flex flex-wrap items-end gap-2"><label className="min-w-44 flex-1 space-y-1 text-xs text-white/55">New plan<select name="planTier" defaultValue={currentTier} className={input}><option value="STARTER">Starter · ₹299</option><option value="GROWTH_PRO">Growth Pro · ₹799</option><option value="ENTERPRISE">Enterprise · ₹1,799</option></select></label><button disabled={pending} className={button}>Update tier</button></form><p className="mt-2 text-xs text-white/45">Tier limits and no-longer-entitled operational flags update together.</p></div>
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">{status === "SUSPENDED" ? "Reactivate gym" : "Suspend gym"}</h3><form onSubmit={(event) => submitReason(event, status === "SUSPENDED" ? "reactivate" : "suspend")} className="mt-3 space-y-2"><label className="block space-y-1 text-xs text-white/55">Required reason<textarea name="reason" required minLength={4} maxLength={1000} rows={2} className={input} placeholder="Record the operational reason" /></label><button disabled={pending} className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${status === "SUSPENDED" ? "bg-[#FF5733]" : "bg-[#C70039]"}`}>{status === "SUSPENDED" ? "Reactivate" : "Suspend"}</button></form></div>
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">Feature override</h3><form onSubmit={submitOverride} className="mt-3 grid gap-2 sm:grid-cols-[1fr_150px_auto]"><label className="sr-only" htmlFor="override-feature">Feature</label><select id="override-feature" name="featureKey" className={input}>{FEATURE_FLAGS.map((key) => <option key={key} value={key}>{key.replaceAll("_", " ")}</option>)}</select><label className="sr-only" htmlFor="override-enabled">Override</label><select id="override-enabled" name="enabled" className={input}><option value="inherit">Inherit</option><option value="true">Enabled</option><option value="false">Disabled</option></select><button disabled={pending} className={button}>Save override</button></form><p className="mt-2 text-xs text-white/45">Only canonical feature keys are accepted. “Inherit” removes an override.</p></div>
    </div>
  </section>;
}

"use client";

import { useState, type FormEvent } from "react";
import { FEATURE_FLAGS, FEATURE_LABELS } from "@/shared/plan-catalog";

export interface PlanSummary { maxActiveMembers: number; memberCeiling: number; extraMemberPackSize: number; extraMemberPackInr: number }
import { useConfirm } from "@/frontend/components/ui/Confirm";

export function GymControls({ gymId, currentTier, status, memberLimit, staffLimit, activeMembers, activeStaff, plan: planRule }: { plan: PlanSummary; gymId: string; currentTier: "STARTER" | "GROWTH_PRO" | "ENTERPRISE"; status: string; memberLimit: number; staffLimit: number; activeMembers: number; activeStaff: number }) {
  const [dialog, ask] = useConfirm();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(false);
  const [temp, setTemp] = useState("");

  async function run(action: Record<string, unknown>, confirm?: { title: string; message?: string; lines?: Array<[string, string]>; danger?: boolean }) {
    if (pending) return;
    if (confirm && (await ask({ ...confirm })) !== "ok") return;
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
    event.preventDefault(); const value = new FormData(event.currentTarget).get("endsOn"); await run({ action: "extend-custom", endsOn: value }, { title: "Set custom expiry?", lines: [["New expiry (IST)", String(value)]] });
  }
  async function submitTier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const planTier = new FormData(event.currentTarget).get("planTier"); await run({ action: "tier", planTier }, { title: "Change plan tier?", message: "Locked modules switch off immediately and limits reset to the new plan defaults.", lines: [["Current", currentTier], ["New", String(planTier)]], danger: true });
  }
  async function submitReason(event: FormEvent<HTMLFormElement>, action: "suspend" | "reactivate") {
    event.preventDefault(); const reason = new FormData(event.currentTarget).get("reason"); await run({ action, reason }, { title: action === "suspend" ? "Suspend this gym?" : "Reactivate this gym?", message: action === "suspend" ? "All staff are locked out and moved to the paused page." : undefined, lines: [["Reason", String(reason)]], danger: action === "suspend" });
  }
  async function submitLimits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const maxActiveMembers = Number(data.get("maxActiveMembers"));
    const maxStaffUsers = Number(data.get("maxStaffUsers"));
    const plan = planRule;
    const over = maxActiveMembers > plan.memberCeiling;
    const decision = await ask({ title: "Save member & staff limits?", message: over ? `This is above the ${plan.memberCeiling}-member ceiling for this plan - normally the gym should move to the next plan.` : undefined, lines: [["Members", `${memberLimit} -> ${maxActiveMembers}`], ["Staff", `${staffLimit} -> ${maxStaffUsers}`], ["In use now", `${activeMembers} members, ${activeStaff} staff`]], editLabel: "Edit", danger: over });
    if (decision === "edit") { (form.elements.namedItem("maxActiveMembers") as HTMLElement | null)?.focus(); return; }
    if (decision !== "ok") return;
    await run({ action: "limits", maxActiveMembers, maxStaffUsers, note: String(data.get("note") ?? "") || undefined });
  }
  async function submitOverride(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget); const value = String(data.get("enabled"));
    await run({ action: "override", featureKey: data.get("featureKey"), enabled: value === "inherit" ? null : value === "true" }, { title: "Apply feature override?", lines: [["Feature", String(data.get("featureKey"))], ["Setting", value]] });
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email"));
    if (pending || (await ask({ title: "Reset this password?", message: "The account is signed out everywhere and must choose a new password at next sign-in.", lines: [["Account", email]], danger: true })) !== "ok") return;
    setPending(true); setNotice(""); setError(false); setTemp("");
    try {
      const response = await fetch(`/super-admin/api/gyms/${encodeURIComponent(gymId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reset-password", email }), cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Action could not be completed.");
      setTemp(result.result.tempPassword);
    } catch (reason) { setError(true); setNotice(reason instanceof Error ? reason.message : "Action could not be completed."); }
    setPending(false);
  }

  const input = "w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white outline-none focus:border-[#FFC300]";
  const button = "rounded-lg bg-[#FF5733] px-4 py-2.5 text-sm font-semibold disabled:opacity-50";
  return <section className="mt-8 rounded-2xl border border-white/10 bg-[#2C3E50] p-5 sm:p-6">
    <h2 className="text-lg font-semibold">Subscription controls</h2>
    <p className="mt-1 text-sm text-white/50">Every change is recorded in the append-only platform audit trail.</p>
    {notice && <p role={error ? "alert" : "status"} className={`mt-4 rounded-lg px-3 py-2 text-sm ${error ? "bg-[#C70039]/20 text-white" : "bg-[#DAF7A6]/10 text-[#DAF7A6]"}`}>{notice}</p>}
    {dialog}
    <div className="mt-5 rounded-xl border border-[#FFC300]/30 p-4">
      <h3 className="font-medium text-[#FFC300]">Member &amp; staff limits</h3>
      <p className="mt-1 text-xs text-white/50">Plan default: {planRule.maxActiveMembers} members included; add-on packs of +{planRule.extraMemberPackSize} (₹{planRule.extraMemberPackInr}/mo) up to {planRule.memberCeiling}; beyond that move the gym to the next plan.</p>
      <form onSubmit={submitLimits} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]">
        <label className="space-y-1 text-xs text-white/55">Active members<input name="maxActiveMembers" type="number" min={1} max={100000} required defaultValue={memberLimit} className={input} /></label>
        <label className="space-y-1 text-xs text-white/55">Staff users<input name="maxStaffUsers" type="number" min={1} max={1000} required defaultValue={staffLimit} className={input} /></label>
        <label className="space-y-1 text-xs text-white/55">Note (optional, e.g. paid +50 pack)<input name="note" maxLength={500} className={input} /></label>
        <button disabled={pending} className={`${button} self-end`}>Save limits</button>
      </form>
    </div>
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">Extend subscription</h3><div className="mt-3 flex flex-wrap gap-2">{([30, 90, 365] as const).map((days) => <button key={days} disabled={pending} onClick={() => run({ action: "extend", days }, { title: `Extend subscription by ${days} days?`, message: "The gym is set to ACTIVE and the new expiry is recorded in the audit trail." })} className={button}>+{days} days</button>)}</div><form onSubmit={submitCustom} className="mt-4 flex flex-wrap items-end gap-2"><label className="min-w-44 flex-1 space-y-1 text-xs text-white/55">Custom end date (IST)<input name="endsOn" type="date" required className={input} /></label><button disabled={pending} className="rounded-lg border border-white/20 px-4 py-2.5 text-sm disabled:opacity-50">Set date</button></form></div>
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">Change tier</h3><form onSubmit={submitTier} className="mt-3 flex flex-wrap items-end gap-2"><label className="min-w-44 flex-1 space-y-1 text-xs text-white/55">New plan<select name="planTier" defaultValue={currentTier} className={input}><option value="STARTER">Starter · ₹299</option><option value="GROWTH_PRO">Growth Pro · ₹799</option><option value="ENTERPRISE">Enterprise · ₹1,799</option></select></label><button disabled={pending} className={button}>Update tier</button></form><p className="mt-2 text-xs text-white/45">Tier limits and no-longer-entitled operational flags update together.</p></div>
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">{status === "SUSPENDED" ? "Reactivate gym" : "Suspend gym"}</h3><form onSubmit={(event) => submitReason(event, status === "SUSPENDED" ? "reactivate" : "suspend")} className="mt-3 space-y-2"><label className="block space-y-1 text-xs text-white/55">Required reason<textarea name="reason" required minLength={4} maxLength={1000} rows={2} className={input} placeholder="Record the operational reason" /></label><button disabled={pending} className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${status === "SUSPENDED" ? "bg-[#FF5733]" : "bg-[#C70039]"}`}>{status === "SUSPENDED" ? "Reactivate" : "Suspend"}</button></form></div>
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">Feature override</h3><form onSubmit={submitOverride} className="mt-3 grid gap-2 sm:grid-cols-[1fr_150px_auto]"><label className="sr-only" htmlFor="override-feature">Feature</label><select id="override-feature" name="featureKey" className={input}>{FEATURE_FLAGS.map((key) => <option key={key} value={key}>{FEATURE_LABELS[key]}</option>)}</select><label className="sr-only" htmlFor="override-enabled">Override</label><select id="override-enabled" name="enabled" className={input}><option value="inherit">Inherit</option><option value="true">Enabled</option><option value="false">Disabled</option></select><button disabled={pending} className={button}>Save override</button></form><p className="mt-2 text-xs text-white/45">Only canonical feature keys are accepted. “Inherit” removes an override.</p></div>
      <div className="rounded-xl border border-white/10 p-4"><h3 className="font-medium">Reset owner or manager password</h3><form onSubmit={submitReset} className="mt-3 flex flex-wrap items-end gap-2"><label className="min-w-44 flex-1 space-y-1 text-xs text-white/55">Their login email<input name="email" type="email" required maxLength={254} autoComplete="off" className={input} /></label><button disabled={pending} className={button}>Reset password</button></form>{temp ? <p role="status" className="mt-3 rounded-lg bg-[#DAF7A6]/10 px-3 py-2 text-sm text-[#DAF7A6]">Temporary password (shown once): <code className="select-all font-semibold">{temp}</code></p> : <p className="mt-2 text-xs text-white/45">For a forgotten password. Confirm who is asking before you share the temporary one.</p>}</div>
    </div>
  </section>;
}

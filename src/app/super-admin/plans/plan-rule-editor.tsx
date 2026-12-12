"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/frontend/components/ui/Confirm";

type RuleValue = { maxActiveMembers: number; maxStaffUsers: number; monthlyInr: number; features: string[]; rateLimits: Record<string, number> };
type RateRule = { key: string; label: string; min: number; max: number };
const input = "w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white outline-none focus:border-[#FFC300]";

export function PlanRuleEditor({ tier, label, gyms, customised, updatedBy, updatedAt, features, rateRules, value, defaults }: {
  tier: string; label: string; gyms: number; customised: boolean; updatedBy: string | null; updatedAt: string | null;
  features: Array<{ key: string; label: string }>; rateRules: RateRule[]; value: RuleValue; defaults: { maxActiveMembers: number; maxStaffUsers: number; monthlyInr: number };
}) {
  const router = useRouter();
  const [dialog, ask] = useConfirm();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set(value.features));

  async function send(body: Record<string, unknown>) {
    setPending(true); setNotice(null);
    try {
      const response = await fetch(`/super-admin/api/plans/${tier}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Plan rule could not be saved.");
      setNotice({ error: false, text: `Saved. ${result.membersMoved ?? 0} gym(s) moved to the new member limit, ${result.staffMoved ?? 0} to the new staff limit.` });
      router.refresh();
    } catch (error) { setNotice({ error: true, text: error instanceof Error ? error.message : "Plan rule could not be saved." }); }
    finally { setPending(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const body = {
      maxActiveMembers: Number(data.get("maxActiveMembers")),
      maxStaffUsers: Number(data.get("maxStaffUsers")),
      monthlyInr: Number(data.get("monthlyInr")),
      features: [...selected],
      rateLimits: Object.fromEntries(rateRules.map((rule) => [rule.key, Number(data.get(`rate:${rule.key}`))])),
      applyToExistingGyms: data.get("applyToExistingGyms") === "on",
    };
    if ([body.maxActiveMembers, body.maxStaffUsers, body.monthlyInr, ...Object.values(body.rateLimits)].some((n) => !Number.isInteger(n))) { setNotice({ error: true, text: "Every number must be a whole number." }); return; }
    const nameOf = (key: string) => features.find((item) => item.key === key)?.label ?? key;
    const removed = value.features.filter((key) => !selected.has(key)).map(nameOf);
    const added = [...selected].filter((key) => !value.features.includes(key)).map(nameOf);
    const decision = await ask({
      title: `Save ${label} rules?`,
      message: `${gyms} real gym(s) are on ${label}.${removed.length ? " Removed modules lock immediately for those gyms (unless a gym has its own override)." : ""}`,
      lines: [
        ["Members included", `${value.maxActiveMembers} -> ${body.maxActiveMembers}`],
        ["Staff seats", `${value.maxStaffUsers} -> ${body.maxStaffUsers}`],
        ["Price / month", `Rs ${value.monthlyInr} -> Rs ${body.monthlyInr}`],
        ["Modules added", added.length ? added.join(", ") : "none"],
        ["Modules removed", removed.length ? removed.join(", ") : "none"],
        ["Existing gyms", body.applyToExistingGyms ? "move gyms on the old default" : "new gyms only"],
      ],
      danger: removed.length > 0 || body.maxActiveMembers < value.maxActiveMembers,
    });
    if (decision !== "ok") return;
    await send(body);
  }

  async function reset() {
    if (pending) return;
    const decision = await ask({ title: `Reset ${label} to shipped defaults?`, lines: [["Members", String(defaults.maxActiveMembers)], ["Staff", String(defaults.maxStaffUsers)], ["Price", `Rs ${defaults.monthlyInr}`]], danger: true });
    if (decision === "ok") await send({ reset: true });
  }

  return <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5 sm:p-6">
    {dialog}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-bold">{label}</h2><p className="mt-1 text-xs text-white/50">{gyms} real gym(s) on this plan · {customised ? `customised${updatedBy ? ` by ${updatedBy}` : ""}${updatedAt ? ` on ${new Date(updatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}` : ""}` : "shipped defaults"}</p></div>
      {customised && <button type="button" onClick={reset} disabled={pending} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/75 hover:bg-white/10 disabled:opacity-50">Reset to defaults</button>}
    </div>
    {notice && <p role={notice.error ? "alert" : "status"} className={`mt-4 rounded-lg px-3 py-2 text-sm ${notice.error ? "bg-[#C70039]/20" : "bg-[#DAF7A6]/10 text-[#DAF7A6]"}`}>{notice.text}</p>}
    <form onSubmit={submit} className="mt-5 space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs text-white/55">Members included<input name="maxActiveMembers" type="number" min={1} max={100000} required defaultValue={value.maxActiveMembers} className={input} /></label>
        <label className="space-y-1 text-xs text-white/55">Staff seats<input name="maxStaffUsers" type="number" min={1} max={1000} required defaultValue={value.maxStaffUsers} className={input} /></label>
        <label className="space-y-1 text-xs text-white/55">Price per month (Rs)<input name="monthlyInr" type="number" min={0} max={1000000} required defaultValue={value.monthlyInr} className={input} /></label>
      </div>
      <fieldset>
        <legend className="text-sm font-medium text-[#FFC300]">Modules included</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ key, label: featureLabel }) => <label key={key} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm">
            <input type="checkbox" checked={selected.has(key)} onChange={(e) => setSelected((prev) => { const next = new Set(prev); if (e.target.checked) next.add(key); else next.delete(key); return next; })} className="size-4 accent-[#FF5733]" />
            <span>{featureLabel}</span>
          </label>)}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium text-[#FFC300]">Rate limits</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          {rateRules.map((rule) => <label key={rule.key} className="space-y-1 text-xs text-white/55">{rule.label}<input name={`rate:${rule.key}`} type="number" min={rule.min} max={rule.max} required defaultValue={value.rateLimits[rule.key]} className={input} /></label>)}
        </div>
      </fieldset>
      <label className="flex items-start gap-2 text-sm text-white/75"><input type="checkbox" name="applyToExistingGyms" defaultChecked className="mt-0.5 size-4 accent-[#FF5733]" /><span>Also move existing {label} gyms that use the current default limits (custom limits are never changed).</span></label>
      <button disabled={pending} className="rounded-lg bg-[#FF5733] px-5 py-2.5 text-sm font-semibold disabled:opacity-50">{pending ? "Saving…" : `Save ${label} rules`}</button>
    </form>
  </section>;
}

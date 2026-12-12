"use client";

import { useState, type FormEvent } from "react";
import { useConfirm } from "@/frontend/components/ui/Confirm";
import { PLAN_LABELS } from "@/shared/plan-catalog";

export function CreateGymForm() {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [dialog, ask] = useConfirm();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const body = Object.fromEntries(new FormData(event.currentTarget).entries());
    const tier = body.planTier as keyof typeof PLAN_LABELS;
    if ((await ask({ title: "Create this gym?", lines: [["Gym", String(body.name)], ["Manager", String(body.ownerEmail)], ["Plan", PLAN_LABELS[tier]], ["Expires", String(body.endsOn)]] })) !== "ok") return;
    setPending(true);
    setNotice("");
    try {
      const response = await fetch("/super-admin/api/gyms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Gym could not be created.");
      window.location.assign(`/super-admin/gyms/${result.gym.id}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Gym could not be created.");
      setPending(false);
    }
  }
  const field = "w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white outline-none focus:border-[#FFC300]";
  return <details className="mb-7 rounded-2xl border border-white/10 bg-[#2C3E50]">
    {dialog}
    <summary className="cursor-pointer list-none px-5 py-4 font-semibold marker:hidden">＋ Create a gym and manager</summary>
    <form onSubmit={submit} className="grid gap-4 border-t border-white/10 p-5 sm:grid-cols-2">
      <label className="space-y-1.5 text-sm">Gym name<input name="name" required minLength={2} maxLength={120} className={field} /></label>
      <label className="space-y-1.5 text-sm">Slug<input name="slug" required pattern="[a-z0-9](?:[a-z0-9\-]{1,60}[a-z0-9])" className={field} placeholder="northside-fitness" /></label>
      <label className="space-y-1.5 text-sm">Manager name<input name="ownerName" required minLength={2} maxLength={100} className={field} /></label>
      <label className="space-y-1.5 text-sm">Manager email<input name="ownerEmail" type="email" required className={field} /></label>
      <label className="space-y-1.5 text-sm">Initial manager password<input name="password" type="password" minLength={12} maxLength={200} autoComplete="new-password" required className={field} /><span className="block text-xs text-white/45">At least 12 characters. The manager must change it at first sign-in.</span></label>
      <label className="space-y-1.5 text-sm">Tier<select name="planTier" className={field} defaultValue="STARTER"><option value="STARTER">Starter</option><option value="GROWTH_PRO">Growth Pro</option><option value="ENTERPRISE">Enterprise</option></select></label>
      <label className="space-y-1.5 text-sm">Subscription state<select name="status" className={field} defaultValue="TRIAL"><option value="TRIAL">Trial</option><option value="ACTIVE">Active / paid</option></select></label>
      <label className="space-y-1.5 text-sm">Expiry date (IST)<input name="endsOn" type="date" required className={field} /></label>
      {notice && <p role="alert" className="rounded-lg bg-[#C70039]/20 px-3 py-2 text-sm text-white sm:col-span-2">{notice}</p>}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><button disabled={pending} className="rounded-lg bg-[#FF5733] px-4 py-2.5 text-sm font-semibold disabled:opacity-50">{pending ? "Creating…" : "Create gym"}</button><p className="text-xs text-white/50">Expiry is stored at end of the selected IST day.</p></div>
    </form>
  </details>;
}

"use client";

import { useState, type FormEvent } from "react";
import { useConfirm } from "@/frontend/components/ui/Confirm";

const input = "w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white outline-none focus:border-[#FFC300]";
const button = "rounded-lg bg-[#FF5733] px-4 py-2.5 text-sm font-semibold disabled:opacity-50";
const ghost = "rounded-lg border border-white/20 px-3 py-2 text-xs text-white/80 hover:bg-white/10 disabled:opacity-50";

/** Empty box = plan default (null). */
function limitFrom(value: FormDataEntryValue | null): number | null {
  const text = String(value ?? "").trim();
  return text === "" ? null : Number(text);
}

function useChainRequest(url: string) {
  const [dialog, ask] = useConfirm();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  async function send(body: Record<string, unknown>, confirm?: { title: string; message?: string; lines?: Array<[string, string]>; danger?: boolean }, onDone?: (result: Record<string, unknown>) => void) {
    if (pending) return;
    if (confirm && (await ask(confirm)) !== "ok") return;
    setPending(true); setNotice(null);
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Action could not be completed.");
      if (onDone) onDone(result); else window.location.reload();
    } catch (reason) {
      setNotice({ text: reason instanceof Error ? reason.message : "Action could not be completed.", error: true });
      setPending(false);
    }
  }
  const banner = notice && <p role="alert" className="mt-3 rounded-lg bg-[#C70039]/20 px-3 py-2 text-sm text-white">{notice.text}</p>;
  return { dialog, pending, send, banner };
}

export function CreateChainForm() {
  const { dialog, pending, send, banner } = useChainRequest("/super-admin/api/chains");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const maxBranches = limitFrom(data.get("maxBranches"));
    await send(
      { name: String(data.get("name") ?? ""), ownerEmail: String(data.get("ownerEmail") ?? ""), maxBranches },
      { title: "Create this chain?", lines: [["Name", String(data.get("name"))], ["Branch limit", maxBranches === null ? "Plan default" : String(maxBranches)]] },
      (result) => { const id = (result.chain as { id?: string } | undefined)?.id; window.location.assign(id ? `/super-admin/chains/${id}` : "/super-admin/chains"); },
    );
  }
  return <section className="mb-6 rounded-2xl border border-white/10 bg-[#2C3E50] p-5">
    {dialog}
    <h2 className="font-semibold">Create a chain</h2>
    <p className="mt-1 text-xs text-white/50">A chain groups gyms as branches under one owner. Leave the branch limit empty to use the plan default: unlimited when every branch is Enterprise, otherwise 1.</p>
    <form onSubmit={submit} className="mt-3 grid gap-2 sm:grid-cols-[2fr_2fr_1fr_auto]">
      <label className="space-y-1 text-xs text-white/55">Chain name<input name="name" required minLength={2} maxLength={120} className={input} placeholder="Aimrix Fitness" /></label>
      <label className="space-y-1 text-xs text-white/55">Owner email (for records)<input name="ownerEmail" type="email" required maxLength={254} className={input} /></label>
      <label className="space-y-1 text-xs text-white/55">Branch limit<input name="maxBranches" type="number" min={1} max={500} className={input} placeholder="Plan default" /></label>
      <button disabled={pending} className={`${button} self-end`}>Create chain</button>
    </form>
    {banner}
  </section>;
}

type Branch = { id: string; name: string; slug: string | null; branchCode: string | null; planTier: string; subscriptionStatus: string };
type Owner = { id: string; email: string; name: string };
type FreeGym = { id: string; name: string; slug: string | null; planTier: string };

export function ChainControls({ chainId, name, maxBranches, branchLimit, branches, owners, unlinkedGyms }: { chainId: string; name: string; maxBranches: number | null; branchLimit: number | null; branches: Branch[]; owners: Owner[]; unlinkedGyms: FreeGym[] }) {
  const { dialog, pending, send, banner } = useChainRequest(`/super-admin/api/chains/${encodeURIComponent(chainId)}`);
  const full = branchLimit !== null && branches.length >= branchLimit;

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = limitFrom(data.get("maxBranches"));
    await send({ action: "update", name: String(data.get("name") ?? ""), maxBranches: next }, { title: "Save chain settings?", lines: [["Name", String(data.get("name"))], ["Branch limit", `${maxBranches ?? "Plan default"} -> ${next ?? "Plan default"}`], ["Branches now", String(branches.length)]] });
  }
  async function addBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const gymId = String(data.get("gymId") ?? "");
    const gym = unlinkedGyms.find((g) => g.id === gymId);
    await send({ action: "add-branch", gymId, branchCode: String(data.get("branchCode") ?? "") || undefined }, { title: "Add this gym as a branch?", message: "Its staff join the chain, and chain owners can switch into it.", lines: [["Gym", gym?.name ?? gymId], ["Plan", gym?.planTier ?? ""]] });
  }
  async function setOwner(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    await send({ action: "set-owner", email }, { title: "Make this login a chain owner?", message: "They are signed out once, then see every branch with a branch switcher and the HQ page.", lines: [["Login", email]] });
  }

  return <div className="mt-6 space-y-5">
    {dialog}
    {banner}
    <section className="rounded-2xl border border-[#FFC300]/30 bg-[#2C3E50] p-5">
      <h2 className="font-semibold text-[#FFC300]">Chain settings</h2>
      <p className="mt-1 text-xs text-white/50">Leave the branch limit empty for the plan default (unlimited when every branch is Enterprise, otherwise 1). A number here overrides the plan.</p>
      <form onSubmit={saveSettings} className="mt-3 grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
        <label className="space-y-1 text-xs text-white/55">Chain name<input name="name" required minLength={2} maxLength={120} defaultValue={name} className={input} /></label>
        <label className="space-y-1 text-xs text-white/55">Branch limit<input name="maxBranches" type="number" min={1} max={500} defaultValue={maxBranches ?? ""} placeholder="Plan default" className={input} /></label>
        <button disabled={pending} className={`${button} self-end`}>Save</button>
      </form>
    </section>

    <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold">Branches</h2><p className="text-sm text-white/60">{branches.length} of {branchLimit === null ? "unlimited" : branchLimit}</p></div>
      {branches.length === 0 ? <p className="mt-3 text-sm text-white/50">No branches yet. Add a gym below.</p> : <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs uppercase tracking-wide text-white/45"><tr><th className="py-2 pr-3">Gym</th><th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Plan</th><th className="py-2 pr-3">Status</th><th className="py-2" /></tr></thead><tbody>{branches.map((b) => <tr key={b.id} className="border-t border-white/5"><td className="py-2 pr-3"><a href={`/super-admin/gyms/${b.id}`} className="font-medium hover:text-[#DAF7A6]">{b.name}</a><p className="text-xs text-white/45">{b.slug ?? b.id}</p></td><td className="py-2 pr-3">{b.branchCode ?? "-"}</td><td className="py-2 pr-3">{b.planTier.replace("_", " ")}</td><td className="py-2 pr-3">{b.subscriptionStatus}</td><td className="py-2 text-right"><button disabled={pending} className={ghost} onClick={() => send({ action: "remove-branch", gymId: b.id }, { title: "Remove this branch from the chain?", message: "The gym keeps its data and logins; chain owners lose access to it.", lines: [["Gym", b.name]], danger: true })}>Remove</button></td></tr>)}</tbody></table></div>}
      <form onSubmit={addBranch} className="mt-4 grid gap-2 border-t border-white/10 pt-4 sm:grid-cols-[2fr_1fr_auto]">
        <label className="space-y-1 text-xs text-white/55">Add a gym as a branch<select name="gymId" required className={input} defaultValue="">{<option value="" disabled>{unlinkedGyms.length ? "Choose a gym" : "No unassigned gyms"}</option>}{unlinkedGyms.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.slug ?? g.id}) · {g.planTier.replace("_", " ")}</option>)}</select></label>
        <label className="space-y-1 text-xs text-white/55">Branch code (optional)<input name="branchCode" maxLength={20} placeholder="KNY-01" className={input} /></label>
        <button disabled={pending || unlinkedGyms.length === 0} className={`${button} self-end`}>Add branch</button>
      </form>
      {full && <p className="mt-2 text-xs text-[#FFC300]">Branch limit reached. Raise the limit above to add more.</p>}
    </section>

    <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5">
      <h2 className="font-semibold">Chain owners</h2>
      <p className="mt-1 text-xs text-white/50">An owner can open every branch and the HQ comparison page. Use an existing staff login (for example a branch manager) from one of the branches.</p>
      {owners.length === 0 ? <p className="mt-3 text-sm text-white/50">No owner yet.</p> : <ul className="mt-3 space-y-2">{owners.map((o) => <li key={o.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2 text-sm"><span>{o.name} <span className="text-white/50">· {o.email}</span></span><button disabled={pending} className={ghost} onClick={() => send({ action: "remove-owner", userId: o.id }, { title: "Remove chain owner?", message: "They become a branch manager of their own branch only.", lines: [["Login", o.email]], danger: true })}>Remove</button></li>)}</ul>}
      <form onSubmit={setOwner} className="mt-4 grid gap-2 border-t border-white/10 pt-4 sm:grid-cols-[3fr_auto]">
        <label className="space-y-1 text-xs text-white/55">Staff login email<input name="email" type="email" required maxLength={254} className={input} /></label>
        <button disabled={pending} className={`${button} self-end`}>Make owner</button>
      </form>
    </section>
  </div>;
}

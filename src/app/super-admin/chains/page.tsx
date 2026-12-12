import Link from "next/link";
import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { listChains } from "@/backend/platform-chains";
import { Panel } from "../components";
import { CreateChainForm } from "./chain-forms";

export default async function PlatformChainsPage() {
  const admin = await requirePlatformAdminPage();
  const chains = await listChains();
  return <Panel name={admin.name} email={admin.email}>
    <div className="mb-7"><p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">MULTI-BRANCH</p><h1 className="mt-2 text-3xl font-bold sm:text-4xl">Branches &amp; chains</h1><p className="mt-2 text-white/55">Group gyms into chains, set how many branches each chain may have, and choose who owns it.</p></div>
    <CreateChainForm />
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#2C3E50]">
      <div className="border-b border-white/10 px-5 py-4"><h2 className="font-semibold">{chains.length} chain{chains.length === 1 ? "" : "s"}</h2></div>
      {chains.length === 0 ? <p className="px-5 py-8 text-sm text-white/55">No chains yet.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="text-xs uppercase tracking-wide text-white/45"><tr><th className="px-5 py-3">Chain</th><th className="px-5 py-3">Branches</th><th className="px-5 py-3">Limit</th><th className="px-5 py-3">Owners</th></tr></thead><tbody>{chains.map((c) => <tr key={c.id} className="border-t border-white/5 hover:bg-white/[0.025]"><td className="px-5 py-3"><Link prefetch={false} href={`/super-admin/chains/${c.id}`} className="font-medium hover:text-[#DAF7A6]">{c.name}</Link><p className="text-xs text-white/45">{c.ownerEmail}</p></td><td className="px-5 py-3">{c.branchCount}</td><td className="px-5 py-3">{c.branchLimit === null ? "Unlimited" : c.branchLimit}{c.maxBranches === null && <span className="text-xs text-white/45"> (plan default)</span>}</td><td className="px-5 py-3 text-xs text-white/60">{c.owners.join(", ") || "None"}</td></tr>)}</tbody></table></div>}
    </section>
  </Panel>;
}

import Link from "next/link";
import type { PlanTier } from "@prisma/client";
import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { listPlatformGyms } from "@/backend/platform-governance";
import { CreateGymForm } from "./create-gym-form";
import { Panel } from "../components";
import { effectiveMemberLimit, effectiveStaffLimit } from "@/shared/plan-catalog";

type Search = { [key: string]: string | string[] | undefined };
function one(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] : value; }
const TIERS: PlanTier[] = ["STARTER", "GROWTH_PRO", "ENTERPRISE"];
const STATUSES = ["TRIAL", "ACTIVE", "GRACE", "SUSPENDED"];
const dates = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export default async function PlatformGymsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const admin = await requirePlatformAdminPage();
  const params = await searchParams;
  const planTier = TIERS.includes(one(params.planTier) as PlanTier) ? one(params.planTier) as PlanTier : undefined;
  const status = STATUSES.includes(one(params.status) ?? "") ? one(params.status) : undefined;
  const pageRaw = Number(one(params.page) ?? "1");
  const page = Number.isSafeInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const result = await listPlatformGyms({ q: one(params.q), planTier, subscriptionStatus: status, page });
  return <Panel name={admin.name} email={admin.email}>
    <div className="mb-7"><p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">TENANT DIRECTORY</p><h1 className="mt-2 text-3xl font-bold sm:text-4xl">Gyms</h1><p className="mt-2 text-white/55">Search, filter, and manage platform subscriptions.</p></div>
    <CreateGymForm />
    <form method="get" className="mb-5 grid gap-3 rounded-2xl border border-white/10 bg-[#2C3E50] p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="space-y-1 text-xs text-white/55">Search gym name or slug<input name="q" defaultValue={one(params.q) ?? ""} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white" maxLength={80} /></label>
      <label className="space-y-1 text-xs text-white/55">Tier<select name="planTier" defaultValue={planTier ?? ""} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white"><option value="">All tiers</option>{TIERS.map((tier) => <option key={tier} value={tier}>{tier.replace("_", " ")}</option>)}</select></label>
      <label className="space-y-1 text-xs text-white/55">Subscription status<select name="status" defaultValue={status ?? ""} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white"><option value="">All statuses</option>{STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <div className="flex items-end gap-2"><button className="rounded-lg bg-[#FF5733] px-4 py-2.5 text-sm font-semibold">Apply filters</button>{(one(params.q) || planTier || status) && <Link prefetch={false} href="/super-admin/gyms" className="rounded-lg border border-white/15 px-4 py-2.5 text-sm text-white/75 hover:bg-white/10">Clear</Link>}</div>
    </form>
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#2C3E50]">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4"><h2 className="font-semibold">{result.total} real gyms</h2><p className="text-xs text-white/50">Page {result.page} of {result.totalPages} · {result.pageSize} per page max</p></div>
      {result.gyms.length === 0 ? <p className="px-5 py-8 text-sm text-white/55">No gyms match these filters.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-sm"><thead className="text-xs uppercase tracking-wide text-white/45"><tr><th className="px-5 py-3">Gym</th><th className="px-5 py-3">Tier</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Expiry (IST)</th><th className="px-5 py-3">Quotas</th></tr></thead><tbody>{result.gyms.map((gym) => <tr key={gym.id} className="border-t border-white/5 hover:bg-white/[0.025]"><td className="px-5 py-3"><Link prefetch={false} href={`/super-admin/gyms/${gym.id}`} className="font-medium hover:text-[#DAF7A6]">{gym.name}</Link><p className="text-xs text-white/45">{gym.slug ?? gym.email ?? gym.id}</p></td><td className="px-5 py-3">{gym.planTier.replace("_", " ")}</td><td className="px-5 py-3"><span className={gym.subscriptionStatus === "SUSPENDED" ? "text-[#C70039]" : gym.subscriptionStatus === "ACTIVE" ? "text-[#DAF7A6]" : "text-[#FFC300]"}>{gym.subscriptionStatus}</span></td><td className="px-5 py-3">{gym.subscriptionEndsAt ? dates.format(gym.subscriptionEndsAt) : "No expiry"}</td><td className="px-5 py-3 text-xs text-white/60">{effectiveMemberLimit(gym.planTier, gym.maxActiveMembers)} members · {effectiveStaffLimit(gym.planTier, gym.maxStaffUsers)} staff</td></tr>)}</tbody></table></div>}
      <div className="flex items-center justify-between border-t border-white/10 px-5 py-4 text-sm"><span className="text-white/45">Showing up to {result.pageSize} results</span><div className="flex gap-2">{result.page > 1 && <Link prefetch={false} className="rounded-lg border border-white/15 px-3 py-2" href={{ pathname: "/super-admin/gyms", query: { ...Object.fromEntries(Object.entries(params).filter(([, value]) => typeof value === "string")), page: String(result.page - 1) } }}>Previous</Link>}{result.page < result.totalPages && <Link prefetch={false} className="rounded-lg border border-white/15 px-3 py-2" href={{ pathname: "/super-admin/gyms", query: { ...Object.fromEntries(Object.entries(params).filter(([, value]) => typeof value === "string")), page: String(result.page + 1) } }}>Next</Link>}</div></div>
    </section>
  </Panel>;
}

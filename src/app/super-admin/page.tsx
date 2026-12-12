import Link from "next/link";
import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { getPlatformOverview } from "@/backend/platform-governance";
import { MetricCard, Panel } from "./components";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export default async function PlatformOverviewPage() {
  const admin = await requirePlatformAdminPage();
  const data = await getPlatformOverview();
  return <Panel name={admin.name} email={admin.email}>
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">SAAS OPERATIONS</p><h1 className="mt-2 text-3xl font-bold sm:text-4xl">Platform overview</h1><p className="mt-2 text-white/55">Real-gym subscription health and monthly recurring revenue.</p></div><div className="rounded-xl border border-[#DAF7A6]/20 bg-[#DAF7A6]/10 px-4 py-3"><p className="text-xs text-white/55">Real platform MRR</p><p className="mt-1 text-xl font-bold text-[#DAF7A6]">{inr.format(data.monthlyRecurringRevenue)}</p></div></div>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <MetricCard label="Real gyms" value={String(data.totalGyms)} caption="Demo gyms excluded" />
      <MetricCard label="Active" value={String(data.active)} />
      <MetricCard label="Trial" value={String(data.trial)} accent="#FFC300" />
      <MetricCard label="Expiring within 7 days" value={String(data.expiringSevenDays)} accent="#FFC300" />
      <MetricCard label="Grace period" value={String(data.grace)} accent="#FFC300" />
      <MetricCard label="Suspended" value={String(data.suspended)} accent="#FF7597" />
    </div>
    <section className="mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#2C3E50]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-4"><div><h2 className="font-semibold">Expiring soon</h2><p className="text-xs text-white/50">Next seven IST days · up to 20 gyms</p></div><Link prefetch={false} href="/super-admin/gyms?status=ACTIVE" className="text-sm font-medium text-[#DAF7A6] hover:underline">View gym directory</Link></div>
      {data.expiringSoon.length === 0 ? <p className="px-5 py-8 text-sm text-white/55">No real gyms expire in the next seven days.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="text-xs uppercase tracking-wide text-white/45"><tr><th className="px-5 py-3">Gym</th><th className="px-5 py-3">Tier</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Expiry (IST)</th></tr></thead><tbody>{data.expiringSoon.map((gym) => <tr key={gym.id} className="border-t border-white/5"><td className="px-5 py-3"><a className="font-medium hover:text-[#DAF7A6]" href={`/super-admin/gyms/${gym.id}`}>{gym.name}</a><p className="text-xs text-white/45">{gym.slug ?? "No slug"}</p></td><td className="px-5 py-3">{gym.planTier.replace("_", " ")}</td><td className="px-5 py-3 text-[#FFC300]">{gym.subscriptionStatus}</td><td className="px-5 py-3">{gym.subscriptionEndsAt ? dateFormat.format(gym.subscriptionEndsAt) : "—"}</td></tr>)}</tbody></table></div>}
    </section>
  </Panel>;
}

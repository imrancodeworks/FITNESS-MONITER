import Link from "next/link";
import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { listPlatformAudit } from "@/backend/platform-governance";
import { Panel } from "../components";

type Search = { [key: string]: string | string[] | undefined };
function one(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] : value; }
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
function preview(value: unknown) { const text = JSON.stringify(value); return text && text.length > 240 ? `${text.slice(0, 237)}…` : text ?? "—"; }

export default async function PlatformAuditPage({ searchParams }: { searchParams: Promise<Search> }) {
  const admin = await requirePlatformAdminPage();
  const params = await searchParams;
  const pageRaw = Number(one(params.page) ?? "1");
  const result = await listPlatformAudit({ action: one(params.action), gymId: one(params.gymId), from: DAY_RE.test(one(params.from) ?? "") ? one(params.from) : undefined, to: DAY_RE.test(one(params.to) ?? "") ? one(params.to) : undefined, page: Number.isSafeInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1 });
  const query = Object.fromEntries(Object.entries(params).filter(([, value]) => typeof value === "string"));
  return <Panel name={admin.name} email={admin.email}>
    <div className="mb-7"><p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">GOVERNANCE</p><h1 className="mt-2 text-3xl font-bold sm:text-4xl">Platform audit trail</h1><p className="mt-2 text-white/55">Immutable operator activity, filtered and paginated in IST.</p></div>
    <form method="get" className="mb-5 grid gap-3 rounded-2xl border border-white/10 bg-[#2C3E50] p-4 sm:grid-cols-2 xl:grid-cols-5">
      <label className="space-y-1 text-xs text-white/55">Action<input name="action" defaultValue={one(params.action) ?? ""} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white" maxLength={80} /></label>
      <label className="space-y-1 text-xs text-white/55">Gym ID<input name="gymId" defaultValue={one(params.gymId) ?? ""} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white" maxLength={80} /></label>
      <label className="space-y-1 text-xs text-white/55">From (IST)<input name="from" type="date" defaultValue={one(params.from) ?? ""} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white" /></label>
      <label className="space-y-1 text-xs text-white/55">To (IST)<input name="to" type="date" defaultValue={one(params.to) ?? ""} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212b] px-3 py-2.5 text-sm text-white" /></label>
      <div className="flex items-end"><button className="rounded-lg bg-[#FF5733] px-4 py-2.5 text-sm font-semibold">Filter</button></div>
    </form>
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#2C3E50]">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4"><h2 className="font-semibold">{result.total} audit records</h2><p className="text-xs text-white/50">Page {result.page} of {result.totalPages} · {result.pageSize} per page max</p></div>
      {result.rows.length === 0 ? <p className="px-5 py-8 text-sm text-white/55">No audit records match these filters.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[940px] text-left text-sm"><thead className="text-xs uppercase tracking-wide text-white/45"><tr><th className="px-4 py-3">When (IST)</th><th className="px-4 py-3">Actor</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Gym</th><th className="px-4 py-3">Before</th><th className="px-4 py-3">After</th></tr></thead><tbody>{result.rows.map((row) => <tr key={row.id} className="border-t border-white/5 align-top"><td className="whitespace-nowrap px-4 py-3 text-white/65">{dateTime.format(row.createdAt)}</td><td className="px-4 py-3"><p>{row.actorEmail}</p><p className="text-xs text-white/40">{row.ipAddress ?? "No IP recorded"}</p></td><td className="px-4 py-3 font-medium text-[#DAF7A6]">{row.action}</td><td className="px-4 py-3">{row.targetGymId ? <Link prefetch={false} href={`/super-admin/gyms/${row.targetGymId}`} className="text-[#FFC300] hover:underline">{row.targetGymId}</Link> : "—"}</td><td className="max-w-60 px-4 py-3"><pre className="whitespace-pre-wrap break-all text-xs text-white/60">{preview(row.beforeJson)}</pre></td><td className="max-w-60 px-4 py-3"><pre className="whitespace-pre-wrap break-all text-xs text-white/60">{preview(row.afterJson)}</pre></td></tr>)}</tbody></table></div>}
      <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-4">{result.page > 1 && <Link prefetch={false} className="rounded-lg border border-white/15 px-3 py-2 text-sm" href={{ pathname: "/super-admin/audit", query: { ...query, page: String(result.page - 1) } }}>Previous</Link>}{result.page < result.totalPages && <Link prefetch={false} className="rounded-lg border border-white/15 px-3 py-2 text-sm" href={{ pathname: "/super-admin/audit", query: { ...query, page: String(result.page + 1) } }}>Next</Link>}</div>
    </section>
  </Panel>;
}

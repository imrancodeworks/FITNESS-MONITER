import { connection } from "next/server";
import { AlertCircle, Building2, DoorOpen, IndianRupee, Users } from "lucide-react";
import { prisma } from "@/backend/prisma";
import { requirePageCapability } from "@/backend/auth-guard";
import { chainBranchStats, chainMonthlyRevenue } from "@/backend/hq";
import { formatINR, round2 } from "@/shared/payments";
import OpenBranchButton from "@/frontend/components/hq/OpenBranchButton";
import { requireFeatureForPage } from "@/backend/feature-flags";

function compactINR(n: number): string {
  if (n >= 1_00_00_000) return `₹${(n / 1_00_00_000).toFixed(1)}Cr`;
  if (n >= 1_00_000) return `₹${(n / 1_00_000).toFixed(1)}L`;
  if (n >= 1_000) return `₹${(n / 1_000).toFixed(1)}k`;
  return `₹${Math.round(n)}`;
}

export default async function HqPage() {
  await connection();
  const ctx = await requirePageCapability("hq.view");
  await requireFeatureForPage(ctx.activeGymId, "multi_branch_hq");

  const org = ctx.organizationId
    ? await prisma.organization.findUnique({ where: { id: ctx.organizationId }, select: { name: true } })
    : null;
  if (!ctx.organizationId || !org) {
    return (
      <div className="card-surface mx-auto max-w-xl p-8 text-center text-sm text-slate-400">
        <Building2 className="mx-auto mb-3 h-10 w-10 text-slate-600" aria-hidden="true" />
        Your account is not linked to a gym chain yet.
      </div>
    );
  }

  const branches = await chainBranchStats(ctx.organizationId);
  const months = await chainMonthlyRevenue(branches.map((b) => b.gymId), 6);
  const sum = (f: (b: (typeof branches)[number]) => number) => round2(branches.reduce((a, b) => a + f(b), 0));
  const maxMonth = Math.max(...months.map((m) => m.total), 0);
  const nameOf = (id: string) => branches.find((b) => b.gymId === id)?.branchCode ?? branches.find((b) => b.gymId === id)?.name ?? id;

  const kpis = [
    { label: "Active members", value: sum((b) => b.activeMembers).toLocaleString("en-IN"), icon: Users, tone: "text-cyan-400" },
    { label: "Check-ins today", value: sum((b) => b.checkinsToday).toLocaleString("en-IN"), icon: DoorOpen, tone: "text-emerald-400" },
    { label: "Revenue this month", value: formatINR(sum((b) => b.revenueThisMonth)), icon: IndianRupee, tone: "text-emerald-400" },
    { label: "Outstanding dues", value: formatINR(sum((b) => b.outstandingDues)), icon: AlertCircle, tone: "text-amber-400" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <p className="text-xs font-semibold tracking-[0.2em] text-cyan-400 uppercase">Chain HQ</p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{org.name}</h1>
        <p className="mt-1 text-sm text-slate-400">
          {branches.length} branch{branches.length === 1 ? "" : "es"} · live performance across the chain
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="card-surface p-4">
            <div className="flex items-center justify-between">
              <p className="text-[11px] tracking-wider text-slate-500 uppercase">{k.label}</p>
              <k.icon className={`h-4 w-4 ${k.tone}`} aria-hidden="true" />
            </div>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular">{k.value}</p>
          </div>
        ))}
      </div>

      {/* Branch comparison */}
      <section className="card-surface overflow-hidden">
        <h2 className="border-b border-slate-800 px-5 py-3 text-base font-semibold">Branch comparison</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="text-xs tracking-wider text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-2.5 font-medium">Branch</th>
                <th className="px-5 py-2.5 text-right font-medium">Active members</th>
                <th className="px-5 py-2.5 text-right font-medium">Check-ins today</th>
                <th className="px-5 py-2.5 text-right font-medium">Revenue (month)</th>
                <th className="px-5 py-2.5 text-right font-medium">Outstanding dues</th>
                <th className="px-5 py-2.5 text-right font-medium" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {branches.map((b) => (
                <tr key={b.gymId} className={b.isActive ? "hover:bg-slate-800/30" : "opacity-50"}>
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-100">{b.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {[b.branchCode, b.city].filter(Boolean).join(" · ")}
                      {!b.isActive && " · inactive"}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right text-slate-200 tabular">{b.activeMembers}</td>
                  <td className="px-5 py-3 text-right text-slate-200 tabular">{b.checkinsToday}</td>
                  <td className="px-5 py-3 text-right font-semibold text-emerald-300 tabular">{formatINR(b.revenueThisMonth)}</td>
                  <td className="px-5 py-3 text-right text-amber-300 tabular">{formatINR(b.outstandingDues)}</td>
                  <td className="px-5 py-3 text-right">
                    {b.isActive && <OpenBranchButton gymId={b.gymId} current={b.gymId === ctx.activeGymId} />}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-700 font-semibold">
              <tr>
                <td className="px-5 py-3 text-slate-200">Chain total</td>
                <td className="px-5 py-3 text-right tabular">{sum((b) => b.activeMembers)}</td>
                <td className="px-5 py-3 text-right tabular">{sum((b) => b.checkinsToday)}</td>
                <td className="px-5 py-3 text-right text-emerald-300 tabular">{formatINR(sum((b) => b.revenueThisMonth))}</td>
                <td className="px-5 py-3 text-right text-amber-300 tabular">{formatINR(sum((b) => b.outstandingDues))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Chain-wide revenue: single series (one hue, no legend), branch split on hover */}
      <section className="card-surface p-5">
        <h2 className="mb-4 text-base font-semibold">Chain revenue collected · last 6 months</h2>
        {maxMonth === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">No payments collected yet.</p>
        ) : (
          <figure>
            <div className="relative h-56 border-b border-slate-700">
              <div className="absolute inset-x-0 border-t border-dashed border-slate-800" style={{ bottom: "50%" }}>
                <span className="absolute -top-2 left-0 text-[10px] text-slate-500 tabular">{compactINR(maxMonth / 2)}</span>
              </div>
              <div className="relative flex h-full items-end gap-[2px] pl-12">
                {months.map((m, i) => {
                  const pct = (m.total / maxMonth) * 100;
                  const latest = i === months.length - 1;
                  return (
                    <div key={m.key} className="group relative flex h-full flex-1 items-end justify-center px-2">
                      <div
                        className={latest ? "w-full max-w-16 rounded-t-[4px] bg-cyan-300" : "w-full max-w-16 rounded-t-[4px] bg-cyan-600 group-hover:bg-cyan-500"}
                        style={{ height: `${Math.max(pct, m.total > 0 ? 1.5 : 0)}%` }}
                      />
                      <span className="pointer-events-none absolute text-[10px] font-semibold text-slate-200 tabular" style={{ bottom: `calc(${pct}% + 4px)` }}>
                        {compactINR(m.total)}
                      </span>
                      <div
                        role="tooltip"
                        className="pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max min-w-40 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs shadow-xl group-hover:block"
                      >
                        <p className="font-semibold text-slate-100">{m.label}</p>
                        <p className="mb-1 text-slate-300 tabular">{formatINR(m.total)}</p>
                        {m.byBranch.map((b) => (
                          <p key={b.gymId} className="flex justify-between gap-4 text-slate-400 tabular">
                            <span>{nameOf(b.gymId)}</span>
                            <span>{formatINR(b.amount)}</span>
                          </p>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex gap-[2px] pl-12 pt-2 text-[11px] text-slate-500">
              {months.map((m) => (
                <span key={m.key} className="flex-1 text-center">
                  {m.label.split(" ")[0]!.slice(0, 3)}
                </span>
              ))}
            </div>
            <figcaption className="mt-2 text-xs text-slate-500">
              Total collected across all branches per month (IST). Current month highlighted; hover a bar for the branch split.
            </figcaption>
            <details className="mt-2 text-xs text-slate-400">
              <summary className="cursor-pointer text-slate-500 hover:text-slate-300">View as table</summary>
              <table className="mt-2 w-full max-w-md text-left">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1 font-medium">Month</th>
                    {branches.map((b) => (
                      <th key={b.gymId} className="py-1 text-right font-medium">
                        {b.branchCode ?? b.name}
                      </th>
                    ))}
                    <th className="py-1 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.key} className="border-t border-slate-800">
                      <td className="py-1">{m.label}</td>
                      {branches.map((b) => (
                        <td key={b.gymId} className="py-1 text-right tabular">
                          {formatINR(m.byBranch.find((x) => x.gymId === b.gymId)?.amount ?? 0)}
                        </td>
                      ))}
                      <td className="py-1 text-right tabular">{formatINR(m.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </figure>
        )}
      </section>
    </div>
  );
}

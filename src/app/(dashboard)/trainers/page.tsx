import { formatIst, istStartOfDay } from "@/shared/ist-date";
import Link from "next/link";
import { connection } from "next/server";
import { AlertTriangle, Award, CalendarCheck, IndianRupee, Power, Users, Wallet } from "lucide-react";

import { prisma } from "@/backend/prisma";
import { getCurrentGymId } from "@/backend/gym";
import { requirePageCapability } from "@/backend/auth-guard";
import { can } from "@/shared/permissions";
import { formatINR } from "@/shared/payments";
import { ptBalance } from "@/shared/crm";
import { istDateKey } from "@/shared/time";
import { istMonthRange, trainerMonthStats } from "@/backend/trainer-stats";
import { cn } from "@/shared/utils";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { getGymSetting } from "@/backend/gym-settings";
import { toggleTrainerActive } from "@/backend/actions/trainers";
import { CancelPackageButton, EmptyTrainers, SessionPunchButton, TrainerToolbar } from "@/frontend/components/trainers/TrainerActions";

export default async function TrainersPage() {
  await connection();
  const ctx = await requirePageCapability("pt.sell");
  const canManage = can(ctx, "pt.manage");
  const gymId = await getCurrentGymId();
  const canPayroll = can(ctx, "payroll.view") && (await isFeatureEnabled(gymId, "trainer_payroll"));
  const now = new Date();
  const month = istMonthRange(undefined, now);

  const [stats, trainers, members, packages] = await Promise.all([
    trainerMonthStats(gymId, month),
    prisma.trainer.findMany({
      where: { gymId, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, ptCommissionPercent: true },
      take: 100,
    }),
    prisma.member.findMany({
      where: { gymId, isArchived: false },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, memberId: true },
      take: 100,
    }),
    prisma.personalTrainingSession.findMany({
      where: { gymId, status: "ACTIVE" },
      orderBy: { endDate: "asc" },
      take: 100,
      include: {
        member: { select: { id: true, fullName: true, memberId: true } },
        trainer: { select: { name: true } },
        logs: { orderBy: { sessionDate: "desc" }, take: 1, select: { sessionDate: true } },
        payments: { where: { isReversed: false }, select: { amount: true } },
      },
    }),
  ]);

  const totals = stats.reduce(
    (a, r) => ({ collected: a.collected + r.ptCollected, sessions: a.sessions + r.sessionsCompleted, pending: a.pending + r.pendingSessions }),
    { collected: 0, sessions: 0, pending: 0 },
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Trainers &amp; PT</h1>
          <p className="mt-1 text-sm text-slate-400">Personal-training packages, session punch-off and trainer performance · {month.label}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canPayroll && <Link prefetch={false}
            href="/reports/trainers"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700 px-4 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            <Wallet className="h-4 w-4" aria-hidden="true" /> Payroll
          </Link>}
          <TrainerToolbar
            trainers={trainers}
            members={members.map((m) => ({ id: m.id, label: `${m.fullName} · ${m.memberId}` }))}
            today={istDateKey(now)}
            canManageTrainers={canManage}
            defaultCommission={Number((await getGymSetting(gymId, "defaultPtCommissionPercent")) ?? 20)}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: "PT fees collected (month)", value: formatINR(totals.collected), icon: IndianRupee, tone: "text-emerald-400" },
          { label: "Sessions delivered (month)", value: totals.sessions, icon: CalendarCheck, tone: "text-cyan-400" },
          { label: "Active PT packages", value: packages.length, icon: Award, tone: "text-violet-400" },
          { label: "Sessions pending", value: totals.pending, icon: Users, tone: "text-amber-400" },
        ].map((s) => (
          <div key={s.label} className="card-surface p-4">
            <div className="flex items-center justify-between">
              <p className="text-[11px] tracking-wider text-slate-500 uppercase">{s.label}</p>
              <s.icon className={`h-4 w-4 ${s.tone}`} aria-hidden="true" />
            </div>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular">{s.value}</p>
          </div>
        ))}
      </div>

      {/* Trainer performance cards */}
      {stats.length === 0 ? (
        <EmptyTrainers />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {stats.map((t) => {
            const active = t.isActive;
            return (
              <div key={t.trainerId} className={cn("card-surface space-y-4 p-5", !active && "opacity-60")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/20 to-emerald-500/20 text-sm font-bold text-cyan-200 ring-1 ring-cyan-500/30">
                      {t.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-100">{t.name}</p>
                      <p className="truncate text-xs text-slate-500">{t.specialization ?? "Trainer"} · {t.commissionPercent}% PT</p>
                    </div>
                  </div>
                  {canManage && <form action={toggleTrainerActive.bind(null, t.trainerId)}>
                    <button type="submit" title={active ? "Deactivate" : "Activate"} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200">
                      <Power className="h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">{active ? "Deactivate trainer" : "Activate trainer"}</span>
                    </button>
                  </form>}
                </div>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Active clients</dt>
                    <dd className="text-lg font-semibold text-slate-100 tabular">{t.activeClients}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Sessions pending</dt>
                    <dd className="text-lg font-semibold text-amber-300 tabular">{t.pendingSessions}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wider text-slate-500 uppercase">PT collected</dt>
                    <dd className="text-lg font-semibold text-emerald-300 tabular">{formatINR(t.ptCollected)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Commission earned</dt>
                    <dd className="text-lg font-semibold text-slate-100 tabular">{formatINR(t.commissionEarned)}</dd>
                  </div>
                </dl>
                <p className="text-xs text-slate-500">
                  {t.sessionsCompleted} session{t.sessionsCompleted === 1 ? "" : "s"} delivered · {t.packagesSold} package{t.packagesSold === 1 ? "" : "s"} sold this month
                </p>
              </div>
            );
          })}
        </div>
      )}

      {/* Floor operations: active packages */}
      <section className="card-surface overflow-hidden">
        <h2 className="border-b border-slate-800 px-5 py-3 text-base font-semibold">Active PT packages · desk punch-off</h2>
        {packages.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">No active PT packages.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="text-xs tracking-wider text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Member</th>
                  <th className="px-5 py-2.5 font-medium">Trainer</th>
                  <th className="px-5 py-2.5 font-medium">Progress</th>
                  <th className="px-5 py-2.5 font-medium">Fee</th>
                  <th className="px-5 py-2.5 font-medium">Valid till</th>
                  <th className="px-5 py-2.5 font-medium">Last session</th>
                  <th className="px-5 py-2.5 text-right font-medium">Punch-off</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {packages.map((p) => {
                  const remaining = p.totalSessions - p.completedSessions;
                  const pct = (p.completedSessions / p.totalSessions) * 100;
                  const expired = p.endDate < istStartOfDay(now);
                  const { paid, balance } = ptBalance(p.packageFee, p.payments);
                  return (
                    <tr key={p.id} className="hover:bg-slate-800/30">
                      <td className="px-5 py-3">
                        <Link prefetch={false} href={`/members/${p.member.id}`} className="font-medium text-slate-100 hover:text-cyan-400">
                          {p.member.fullName}
                        </Link>
                        <div className="font-mono text-[11px] text-slate-500">{p.member.memberId}</div>
                      </td>
                      <td className="px-5 py-3 text-slate-300">{p.trainer.name}</td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-800">
                            <div className="h-full rounded-full bg-cyan-500" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="text-xs text-slate-400 tabular">
                            {p.completedSessions}/{p.totalSessions} · {remaining} left
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3 text-xs">
                        <div className="text-slate-300 tabular">{formatINR(paid)} / {formatINR(p.packageFee)}</div>
                        {balance > 0.009 ? (
                          <Link prefetch={false}
                            href={`/payments/new?ptPackageId=${p.id}`}
                            className="mt-1 inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300 hover:bg-amber-500/25"
                          >
                            Collect {formatINR(balance)}
                          </Link>
                        ) : (
                          <span className="mt-1 inline-block text-emerald-400">Paid</span>
                        )}
                      </td>
                      <td className={cn("px-5 py-3 text-xs", expired ? "text-rose-400" : "text-slate-400")}>
                        {expired && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />}
                        {formatIst(p.endDate, "dd MMM yyyy")}
                        {expired && " (expired)"}
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-400">{p.logs[0] ? formatIst(p.logs[0].sessionDate, "dd MMM, hh:mm a") : "—"}</td>
                      <td className="px-5 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <SessionPunchButton packageId={p.id} remaining={remaining} />
                          {canManage && <CancelPackageButton packageId={p.id} memberName={p.member.fullName} />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

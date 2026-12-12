import { formatIst } from "@/shared/ist-date";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { CalendarCheck, Dumbbell, IndianRupee, LogOut, Users } from "lucide-react";
import { prisma } from "@/backend/prisma";
import { requirePageCapability } from "@/backend/auth-guard";
import { logout } from "@/backend/actions/auth";
import { formatINR, round2 } from "@/shared/payments";
import { formatIstTime, istDateKey } from "@/shared/time";
import { istMonthRange } from "@/backend/trainer-stats";
import { SessionPunchButton } from "@/frontend/components/trainers/TrainerActions";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { istEndOfDay } from "@/shared/ist-date";
import OnboardingTasksWidget from "@/frontend/components/member/OnboardingTasksWidget";

export const metadata = { title: "Trainer Portal" };

/**
 * Streamlined trainer view: own active clients, one-tap session punch-off,
 * today's log and own commission only — no gym-wide data.
 */
export default async function TrainerPortalPage({ searchParams }: PageProps<"/trainer-portal">) {
  await connection();
  const ctx = await requirePageCapability("pt.punch");
  if (ctx.role !== "TRAINER") redirect("/trainers");

  const trainer = ctx.trainerId
    ? await prisma.trainer.findFirst({
        where: { id: ctx.trainerId, gymId: ctx.homeGymId },
        select: { id: true, name: true, specialization: true, gym: { select: { name: true } } },
      })
    : null;

  const header = (
    <header className="flex items-center justify-between border-b border-slate-800 pb-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/10 ring-1 ring-cyan-500/30">
          <Dumbbell className="h-5 w-5 text-cyan-400" aria-hidden="true" />
        </div>
        <div>
          <p className="font-semibold text-slate-100">{trainer?.name ?? ctx.name}</p>
          <p className="text-xs text-slate-500">{trainer?.gym.name ?? "Trainer portal"}</p>
        </div>
      </div>
      <form action={logout}>
        <button type="submit" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 px-3 text-sm text-slate-300 hover:bg-slate-800">
          <LogOut className="h-4 w-4" aria-hidden="true" /> Logout
        </button>
      </form>
    </header>
  );

  if (!trainer) {
    return (
      <div className="space-y-6">
        {header}
        <div className="card-surface p-8 text-center text-sm text-slate-400">
          Your login is not linked to a trainer profile yet. Ask your branch manager to link it.
        </div>
      </div>
    );
  }

  const now = new Date();
  const month = istMonthRange(undefined, now);
  const todayStart = new Date(`${istDateKey(now)}T00:00:00+05:30`);
  const onboardingEnabled = await isFeatureEnabled(ctx.homeGymId, "beginner_onboarding");

  const [packages, todayLogs, monthAgg] = await Promise.all([
    prisma.personalTrainingSession.findMany({
      where: { trainerId: trainer.id, gymId: ctx.homeGymId, status: "ACTIVE" },
      orderBy: { endDate: "asc" },
      take: 100,
      select: {
        id: true, memberId: true, totalSessions: true, completedSessions: true, endDate: true,
        member: { select: { fullName: true, memberId: true } },
        logs: { orderBy: { sessionDate: "desc" }, take: 1, select: { sessionDate: true } },
      },
    }),
    prisma.pTSessionLog.findMany({
      where: { trainerId: trainer.id, sessionDate: { gte: todayStart } },
      orderBy: { sessionDate: "desc" },
      take: 100,
      select: { id: true, sessionId: true, sessionNumber: true, sessionDate: true, member: { select: { fullName: true } } },
    }),
    prisma.pTSessionLog.aggregate({
      where: { trainerId: trainer.id, sessionDate: { gte: month.start, lt: month.end } },
      _count: { _all: true },
      _sum: { commissionAmount: true },
    }),
  ]);
  const doneToday = new Set(todayLogs.map((l) => l.sessionId));
  const onboardingPage = Math.max(1, Number((await searchParams).onboardingPage ?? 1) || 1);
  const onboardingCount = onboardingEnabled ? await prisma.onboardingMilestone.count({ where: { gymId: ctx.homeGymId, status: "PENDING", dueDate: { lte: istEndOfDay(now) }, member: { ptPackages: { some: { trainerId: trainer.id, status: "ACTIVE" } } } } }) : 0;
  const onboardingRows = onboardingEnabled ? await prisma.onboardingMilestone.findMany({ where: { gymId: ctx.homeGymId, status: "PENDING", dueDate: { lte: istEndOfDay(now) }, member: { ptPackages: { some: { trainerId: trainer.id, status: "ACTIVE" } } } }, orderBy: { dueDate: "asc" }, skip: (Math.min(onboardingPage, Math.max(1, Math.ceil(onboardingCount/8)))-1)*8, take: 8, include: { member: { select: { id: true, fullName: true } } } }) : [];

  return (
    <div className="space-y-6">
      {header}
      {onboardingEnabled && <OnboardingTasksWidget trainer rows={onboardingRows} page={Math.min(onboardingPage, Math.max(1, Math.ceil(onboardingCount / 8)))} totalPages={Math.max(1, Math.ceil(onboardingCount / 8))} />}

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: "Active clients", value: String(new Set(packages.map((p) => p.memberId)).size), icon: Users },
          { label: "Sessions this month", value: String(monthAgg._count._all), icon: CalendarCheck },
          { label: `My commission · ${month.label.split(" ")[0]}`, value: formatINR(round2(monthAgg._sum.commissionAmount ?? 0)), icon: IndianRupee },
        ].map((s) => (
          <div key={s.label} className="card-surface p-3">
            <s.icon className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <p className="mt-2 text-lg font-bold text-slate-100 tabular">{s.value}</p>
            <p className="text-[11px] leading-tight text-slate-500">{s.label}</p>
          </div>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-slate-400 uppercase">My clients · punch-off</h2>
        {packages.length === 0 && <p className="card-surface p-6 text-center text-sm text-slate-500">No active PT clients.</p>}
        {packages.map((p) => {
          const remaining = p.totalSessions - p.completedSessions;
          return (
            <div key={p.id} className="card-surface space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-100">{p.member.fullName}</p>
                  <p className="font-mono text-[11px] text-slate-500">{p.member.memberId}</p>
                </div>
                {doneToday.has(p.id) && (
                  <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">Done today</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full rounded-full bg-cyan-500" style={{ width: `${(p.completedSessions / p.totalSessions) * 100}%` }} />
                </div>
                <span className="text-xs text-slate-400 tabular">
                  {p.completedSessions}/{p.totalSessions} · {remaining} left
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  Valid till {formatIst(p.endDate, "dd MMM")}
                  {p.logs[0] && <> · last {formatIst(p.logs[0].sessionDate, "dd MMM")}</>}
                </span>
                <SessionPunchButton packageId={p.id} remaining={remaining} />
              </div>
            </div>
          );
        })}
      </section>

      <section className="card-surface p-4">
        <h2 className="mb-2 text-sm font-semibold text-slate-300">Today&apos;s sessions ({todayLogs.length})</h2>
        {todayLogs.length === 0 ? (
          <p className="text-sm text-slate-500">No sessions logged yet today.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {todayLogs.map((l) => (
              <li key={l.id} className="flex justify-between text-slate-300">
                <span>{l.member.fullName} · session {l.sessionNumber}</span>
                <span className="text-slate-500 tabular">{formatIstTime(l.sessionDate)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

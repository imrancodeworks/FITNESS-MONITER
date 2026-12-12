import { prisma } from "@/backend/prisma";
import { round2 } from "@/shared/payments";
import { istDateKey } from "@/shared/time";

export interface MonthRange {
  /** "YYYY-MM" */
  key: string;
  label: string;
  start: Date;
  end: Date;
}

const monthLabelFmt = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

/** IST calendar month. Invalid / missing input falls back to the current month. */
export function istMonthRange(ym: string | undefined, now = new Date()): MonthRange {
  const key = ym && /^\d{4}-(0[1-9]|1[0-2])$/.test(ym) ? ym : istDateKey(now).slice(0, 7);
  const [y, m] = key.split("-").map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const start = new Date(`${key}-01T00:00:00+05:30`);
  return { key, label: monthLabelFmt.format(start), start, end: new Date(`${next}-01T00:00:00+05:30`) };
}

/** The last `count` months (newest first) for a month picker. */
export function recentMonths(count: number, now = new Date()): MonthRange[] {
  const out: MonthRange[] = [];
  let cursor = istMonthRange(undefined, now);
  for (let i = 0; i < count; i++) {
    out.push(cursor);
    cursor = istMonthRange(undefined, new Date(cursor.start.getTime() - 24 * 60 * 60 * 1000));
  }
  return out;
}

export interface TrainerMonthRow {
  trainerId: string;
  name: string;
  phone: string;
  specialization: string | null;
  isActive: boolean;
  baseSalary: number;
  commissionPercent: number;
  /** PT sessions delivered (logged) in the month. */
  sessionsCompleted: number;
  /** Fees of PT packages sold (started) in the month. */
  packageRevenue: number;
  packagesSold: number;
  /** PT package fees actually collected (payments dated) in the month. */
  ptCollected: number;
  /** Commission credited for sessions delivered in the month. */
  commissionEarned: number;
  netPayout: number;
  /** Live (not month-bound): clients on active packages and their sessions left. */
  activeClients: number;
  pendingSessions: number;
}

/**
 * Payroll basis: commission is earned per PT session delivered (each log
 * carries its share of the package's booked commission). Salary is the
 * trainer's base monthly salary. Package revenue is reported for the month
 * the package started.
 */
export async function trainerMonthStats(gymId: string, range: MonthRange): Promise<TrainerMonthRow[]> {
  const [trainers, logs, sales, active, collected] = await Promise.all([
    prisma.trainer.findMany({ where: { gymId }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.pTSessionLog.groupBy({
      by: ["trainerId"],
      where: { gymId, sessionDate: { gte: range.start, lt: range.end } },
      _count: { _all: true },
      _sum: { commissionAmount: true },
    }),
    prisma.personalTrainingSession.groupBy({
      by: ["trainerId"],
      where: { gymId, startDate: { gte: range.start, lt: range.end }, status: { not: "CANCELLED" } },
      _count: { _all: true },
      _sum: { packageFee: true },
    }),
    prisma.personalTrainingSession.findMany({
      where: { gymId, status: "ACTIVE" },
      select: { trainerId: true, memberId: true, totalSessions: true, completedSessions: true },
    }),
    prisma.payment.findMany({
      where: { gymId, isReversed: false, ptPackageId: { not: null }, date: { gte: range.start, lt: range.end } },
      select: { amount: true, ptPackage: { select: { trainerId: true } } },
    }),
  ]);

  return trainers
    .map((t) => {
      const l = logs.find((x) => x.trainerId === t.id);
      const s = sales.find((x) => x.trainerId === t.id);
      const mine = active.filter((a) => a.trainerId === t.id);
      const commissionEarned = round2(l?._sum.commissionAmount ?? 0);
      const sessionsCompleted = l?._count._all ?? 0;
      return {
        trainerId: t.id,
        name: t.name,
        phone: t.phone,
        specialization: t.specialization,
        isActive: t.isActive,
        baseSalary: t.baseMonthlySalary,
        commissionPercent: t.ptCommissionPercent,
        sessionsCompleted,
        packageRevenue: round2(s?._sum.packageFee ?? 0),
        packagesSold: s?._count._all ?? 0,
        ptCollected: round2(collected.filter((p) => p.ptPackage?.trainerId === t.id).reduce((a, p) => a + p.amount, 0)),
        commissionEarned,
        // Inactive trainers are only paid for work actually logged that month.
        netPayout: round2((t.isActive ? t.baseMonthlySalary : 0) + commissionEarned),
        activeClients: new Set(mine.map((a) => a.memberId)).size,
        pendingSessions: mine.reduce((sum, a) => sum + (a.totalSessions - a.completedSessions), 0),
      };
    })
    .filter((r) => r.isActive || r.sessionsCompleted > 0 || r.packagesSold > 0);
}

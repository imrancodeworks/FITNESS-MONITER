import { prisma } from "@/backend/prisma";
import { trainerMonthStats, type MonthRange } from "@/backend/trainer-stats";
import { round2 } from "@/shared/payments";
import { ROLE_LABELS } from "@/shared/permissions";
import { payrollTotal, type PayrollRow } from "@/shared/payroll";

/**
 * The salary sheet of one gym for one IST month: trainers (salary + PT commission
 * for delivered sessions) and staff logins (fixed salary), plus what was already paid.
 * A trainer with a login appears once, as the trainer.
 */
export async function getPayroll(gymId: string, range: MonthRange): Promise<PayrollRow[]> {
  const [trainers, stats, activePackages, staff, payments] = await Promise.all([
    prisma.trainer.findMany({ where: { gymId }, select: { id: true, createdAt: true } }),
    trainerMonthStats(gymId, range),
    prisma.personalTrainingSession.findMany({
      where: { gymId, status: "ACTIVE" },
      select: { trainerId: true, totalSessions: true, completedSessions: true, trainerCommissionAmount: true },
    }),
    prisma.user.findMany({
      where: { gymId, trainerId: null, isActive: true, role: { in: ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] }, createdAt: { lt: range.end } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, monthlySalary: true },
    }),
    prisma.payrollPayment.findMany({ where: { gymId, month: range.key } }),
  ]);
  const joined = new Map(trainers.map((t) => [t.id, t.createdAt]));
  const paid = new Map(payments.map((p) => [`${p.payeeType}:${p.payeeId}`, p]));
  const toPaid = (key: string) => {
    const p = paid.get(key);
    return p
      ? { id: p.id, baseSalary: p.baseSalary, commission: p.commission, bonus: p.bonus, bonusNote: p.bonusNote, total: p.totalAmount, paymentMode: p.paymentMode, paidAt: p.paidAt }
      : null;
  };

  const rows: PayrollRow[] = [
    ...stats
      // Someone added after the month ended is not on that month's sheet unless they worked in it.
      .filter((t) => (joined.get(t.trainerId) ?? range.start) < range.end || t.sessionsCompleted > 0)
      .map((t) => ({
        key: `TRAINER:${t.trainerId}`,
        type: "TRAINER" as const,
        id: t.trainerId,
        name: t.name,
        roleLabel: t.isActive ? "Trainer" : "Trainer (inactive)",
        salary: t.isActive ? t.baseSalary : 0,
        commission: t.commissionEarned,
        sessions: t.sessionsCompleted,
        pendingCommission: round2(
          activePackages
            .filter((p) => p.trainerId === t.trainerId)
            .reduce((sum, p) => sum + (p.trainerCommissionAmount * (p.totalSessions - p.completedSessions)) / p.totalSessions, 0),
        ),
        commissionPercent: t.commissionPercent,
        paid: toPaid(`TRAINER:${t.trainerId}`),
      })),
    ...staff.map((u) => ({
      key: `STAFF:${u.id}`,
      type: "STAFF" as const,
      id: u.id,
      name: u.name,
      roleLabel: ROLE_LABELS[u.role],
      salary: u.monthlySalary,
      commission: 0,
      sessions: 0,
      pendingCommission: 0,
      commissionPercent: null,
      paid: toPaid(`STAFF:${u.id}`),
    })),
  ];

  // Keep paid people on the sheet after they leave.
  const listed = new Set(rows.map((r) => r.key));
  for (const p of payments) {
    const key = `${p.payeeType}:${p.payeeId}`;
    if (listed.has(key)) continue;
    rows.push({
      key,
      type: p.payeeType === "TRAINER" ? "TRAINER" : "STAFF",
      id: p.payeeId,
      name: p.payeeName,
      roleLabel: "Former employee",
      salary: p.baseSalary,
      commission: p.commission,
      sessions: 0,
      pendingCommission: 0,
      commissionPercent: null,
      paid: toPaid(key),
    });
  }
  return rows;
}

/** What a row is (or was) paid. */
export function rowTotal(r: PayrollRow): number {
  return r.paid ? r.paid.total : payrollTotal(r.salary, r.commission, 0);
}

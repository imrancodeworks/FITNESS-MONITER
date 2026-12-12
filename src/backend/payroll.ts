import { prisma } from "@/backend/prisma";
import { trainerMonthStats, type MonthRange } from "@/backend/trainer-stats";
import { round2 } from "@/shared/payments";
import { ROLE_LABELS } from "@/shared/permissions";
import { daysInMonth, payableDays, payrollTotal, payTerms, salaryForDays, type PayrollRow, type PayTerms } from "@/shared/payroll";
import { istDateKey } from "@/shared/time";
import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * The salary sheet of one gym for one IST month: trainers (salary + PT commission
 * for delivered sessions) and staff logins (fixed salary), plus what was already paid.
 * A trainer with a login appears once, as the trainer.
 */
export async function getPayroll(gymId: string, range: MonthRange): Promise<PayrollRow[]> {
  const [trainers, stats, activePackages, staff, payments] = await Promise.all([
    prisma.trainer.findMany({ where: { gymId } }),
    trainerMonthStats(gymId, range),
    prisma.personalTrainingSession.findMany({
      where: { gymId, status: "ACTIVE" },
      select: { trainerId: true, totalSessions: true, completedSessions: true, trainerCommissionAmount: true },
    }),
    prisma.user.findMany({
      // People who have left stay on the sheet of any month they worked in.
      where: { gymId, trainerId: null, role: { in: ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] }, OR: [{ isActive: true }, { leftOn: { gte: range.start } }] },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, monthlySalary: true, payType: true, dailyRate: true, joinedOn: true, leftOn: true, createdAt: true, isActive: true },
    }),
    prisma.payrollPayment.findMany({ where: { gymId, month: range.key } }),
  ]);
  // Commission earned but never paid, over the months already run: sessions logged after a month's
  // payroll was recorded would otherwise never be paid. Positive = still owed, negative = already
  // paid in advance by a later run; it can never be paid twice.
  const balances = await prisma.$queryRaw<{ trainerId: string; balance: number }[]>`
    SELECT r."payeeId" AS "trainerId", SUM(COALESCE((
        SELECT SUM(l."commissionAmount") FROM "PTSessionLog" l
        WHERE l."gymId" = r."gymId" AND l."trainerId" = r."payeeId"
          AND to_char(l."sessionDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = r."month"), 0) - r."commission")::float8 AS "balance"
    FROM "PayrollPayment" r
    WHERE r."gymId" = ${gymId} AND r."payeeType" = 'TRAINER'
    GROUP BY r."payeeId"`;
  const owed = new Map(balances.map((b) => [b.trainerId, round2(b.balance)]));
  const due = (trainerId: string, earned: number) => round2(Math.max(0, earned + (owed.get(trainerId) ?? 0)));
  const byId = new Map(trainers.map((t) => [t.id, t]));
  const monthDays = daysInMonth(range.key);
  /** Salary columns of one row: what was recorded if paid, otherwise what the terms give today. */
  const pay = (terms: PayTerms, record: { baseSalary: number; daysPaid: number | null } | undefined) => {
    const days = record ? record.daysPaid ?? payableDays(terms, range.key) : payableDays(terms, range.key);
    return {
      salary: record ? record.baseSalary : salaryForDays(terms, range.key, days),
      payType: terms.payType, monthlyRate: terms.monthlyRate, dailyRate: terms.dailyRate, days, monthDays,
      joinedOn: istDateKey(terms.joinedOn), leftOn: terms.leftOn ? istDateKey(terms.leftOn) : null,
    };
  };
  const paid = new Map(payments.map((p) => [`${p.payeeType}:${p.payeeId}`, p]));
  const toPaid = (key: string) => {
    const p = paid.get(key);
    return p
      ? { id: p.id, baseSalary: p.baseSalary, commission: p.commission, bonus: p.bonus, bonusNote: p.bonusNote, total: p.totalAmount, paymentMode: p.paymentMode, paidAt: p.paidAt }
      : null;
  };

  const rows: PayrollRow[] = [
    ...stats.flatMap((t) => {
      const trainer = byId.get(t.trainerId)!;
      const terms = payTerms(trainer, trainer.baseMonthlySalary);
      const key = `TRAINER:${t.trainerId}`;
      const record = paid.get(key);
      const worked = payableDays(terms, range.key) > 0 || istDateKey(terms.joinedOn) < istDateKey(range.end);
      // Someone added after the month ended is not on that month's sheet unless they worked in it.
      if (!record && !(worked && (trainer.isActive || payableDays(terms, range.key) > 0)) && t.sessionsCompleted === 0) return [];
      return [{
        key,
        type: "TRAINER" as const,
        id: t.trainerId,
        name: t.name,
        roleLabel: t.isActive ? "Trainer" : "Trainer (inactive)",
        ...pay(terms, record),
        commission: record?.commission ?? due(t.trainerId, t.commissionEarned),
        sessions: t.sessionsCompleted,
        pendingCommission: round2(
          activePackages
            .filter((p) => p.trainerId === t.trainerId)
            .reduce((sum, p) => sum + (p.trainerCommissionAmount * (p.totalSessions - p.completedSessions)) / p.totalSessions, 0),
        ),
        commissionPercent: t.commissionPercent,
        paid: toPaid(key),
      }];
    }),
    ...staff.flatMap((u) => {
      const terms = payTerms(u, u.monthlySalary);
      const key = `STAFF:${u.id}`;
      if (!paid.get(key) && istDateKey(terms.joinedOn) >= istDateKey(range.end)) return [];
      return [{
        key,
        type: "STAFF" as const,
        id: u.id,
        name: u.name,
        roleLabel: ROLE_LABELS[u.role],
        ...pay(terms, paid.get(key)),
        commission: 0,
        sessions: 0,
        pendingCommission: 0,
        commissionPercent: null,
        paid: toPaid(key),
      }];
    }),
  ];

  // A trainer who has left but is still owed commission stays on the sheet until it is paid.
  const onSheet = new Set(rows.map((r) => r.key));
  for (const t of trainers) {
    const key = `TRAINER:${t.id}`;
    if (onSheet.has(key) || paid.has(key) || due(t.id, 0) <= 0) continue;
    rows.push({ key, type: "TRAINER", id: t.id, name: t.name, roleLabel: "Trainer (inactive)", salary: 0, monthlyRate: 0, dailyRate: 0, days: 0, monthDays, payType: "MONTHLY", joinedOn: null, leftOn: null, commission: due(t.id, 0), sessions: 0, pendingCommission: 0, commissionPercent: null, paid: null });
  }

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
      monthlyRate: 0, dailyRate: 0, days: p.daysPaid ?? 0, monthDays, payType: "MONTHLY", joinedOn: null, leftOn: null,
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

/**
 * Salary owed for each month but not yet recorded in Payroll, split by trainers and staff, so
 * Profit & Loss charges pay to the month it was earned in using the same rule as the salary sheet.
 */
export async function unpaidSalaries(gymId: string, months: string[], db: PrismaClient | Prisma.TransactionClient = prisma): Promise<Map<string, { trainer: number; staff: number }>> {
  const [trainers, staff, records] = await Promise.all([
    db.trainer.findMany({ where: { gymId } }),
    db.user.findMany({ where: { gymId, trainerId: null, role: { in: ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] } } }),
    db.payrollPayment.findMany({ where: { gymId, month: { in: months } }, select: { month: true, payeeType: true, payeeId: true } }),
  ]);
  const done = new Set(records.map((r) => `${r.month}:${r.payeeType}:${r.payeeId}`));
  const owed = (type: "TRAINER" | "STAFF", id: string, terms: PayTerms, month: string) =>
    done.has(`${month}:${type}:${id}`) ? 0 : salaryForDays(terms, month, payableDays(terms, month));
  return new Map(months.map((month) => [month, {
    trainer: round2(trainers.reduce((sum, t) => sum + owed("TRAINER", t.id, payTerms(t, t.baseMonthlySalary), month), 0)),
    staff: round2(staff.reduce((sum, u) => sum + owed("STAFF", u.id, payTerms(u, u.monthlySalary), month), 0)),
  }]));
}

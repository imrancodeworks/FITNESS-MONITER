import { Prisma } from "@prisma/client";
import { istStartOfDay } from "@/shared/ist-date";
import { prisma } from "@/backend/prisma";
import { round2 } from "@/shared/payments";
import { istDateKey } from "@/shared/time";
import { istMonthRange, recentMonths } from "@/backend/trainer-stats";

export interface BranchStats {
  gymId: string;
  name: string;
  branchCode: string | null;
  city: string | null;
  isActive: boolean;
  activeMembers: number;
  checkinsToday: number;
  revenueThisMonth: number;
  outstandingDues: number;
}

export interface MonthlyRevenue {
  key: string;
  label: string;
  total: number;
  byBranch: { gymId: string; amount: number }[];
}

/** Side-by-side KPIs for every branch of an organization (aggregated in SQL). */
export async function chainBranchStats(organizationId: string, now = new Date()): Promise<BranchStats[]> {
  const gyms = await prisma.gym.findMany({
    where: { organizationId },
    orderBy: [{ branchCode: "asc" }, { name: "asc" }],
    select: { id: true, name: true, branchCode: true, city: true, isActive: true },
  });
  if (!gyms.length) return [];
  const ids = gyms.map((g) => g.id);
  const month = istMonthRange(undefined, now);
  const today = istDateKey(now);

  const [active, checkins, revenue, dues] = await Promise.all([
    prisma.$queryRaw<{ gymId: string; n: number }[]>`
      SELECT m."gymId", COUNT(DISTINCT m."id")::int AS n
      FROM "Member" m JOIN "Membership" ms ON ms."memberId" = m."id"
      WHERE m."gymId" IN (${Prisma.join(ids)}) AND NOT m."isArchived"
        AND ms."startDate" <= ${now} AND ms."endDate" >= ${istStartOfDay(now)}
      GROUP BY 1`,
    prisma.attendance.groupBy({
      by: ["gymId"],
      where: { gymId: { in: ids }, date: today, verifiedStatus: "ALLOWED", punchDirection: "IN" },
      _count: { _all: true },
    }),
    prisma.payment.groupBy({
      by: ["gymId"],
      where: { gymId: { in: ids }, isReversed: false, date: { gte: month.start, lt: month.end } },
      _sum: { amount: true },
    }),
    prisma.$queryRaw<{ gymId: string; due: number }[]>`
      SELECT ms."gymId",
             COALESCE(SUM(GREATEST(ms."fee" + COALESCE(ms."admissionFee", 0) - COALESCE(ms."discount", 0) - COALESCE(a.paid, 0), 0)), 0)::float8 AS due
      FROM "Membership" ms
      LEFT JOIN (
        SELECT pa."membershipId", SUM(pa."amount") AS paid
        FROM "PaymentAllocation" pa JOIN "Payment" p ON p."id" = pa."paymentId" AND NOT p."isReversed"
        GROUP BY 1
      ) a ON a."membershipId" = ms."id"
      WHERE ms."gymId" IN (${Prisma.join(ids)})
      GROUP BY 1`,
  ]);

  return gyms.map((g) => ({
    gymId: g.id,
    name: g.name,
    branchCode: g.branchCode,
    city: g.city,
    isActive: g.isActive,
    activeMembers: active.find((x) => x.gymId === g.id)?.n ?? 0,
    checkinsToday: checkins.find((x) => x.gymId === g.id)?._count._all ?? 0,
    revenueThisMonth: round2(revenue.find((x) => x.gymId === g.id)?._sum.amount ?? 0),
    outstandingDues: round2(dues.find((x) => x.gymId === g.id)?.due ?? 0),
  }));
}

/** Chain-wide revenue for the last `months` IST months, with per-branch split. */
export async function chainMonthlyRevenue(gymIds: string[], months = 6, now = new Date()): Promise<MonthlyRevenue[]> {
  const ranges = recentMonths(months, now).reverse();
  if (!gymIds.length) return ranges.map((r) => ({ key: r.key, label: r.label, total: 0, byBranch: [] }));
  const rows = await prisma.$queryRaw<{ ym: string; gymId: string; amount: number }[]>`
    SELECT TO_CHAR("date" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS ym,
           "gymId", SUM("amount")::float8 AS amount
    FROM "Payment"
    WHERE "gymId" IN (${Prisma.join(gymIds)}) AND NOT "isReversed"
      AND "date" >= ${ranges[0]!.start} AND "date" < ${ranges[ranges.length - 1]!.end}
    GROUP BY 1, 2`;
  return ranges.map((r) => {
    const byBranch = rows.filter((x) => x.ym === r.key).map((x) => ({ gymId: x.gymId, amount: round2(x.amount) }));
    return { key: r.key, label: r.label, total: round2(byBranch.reduce((a, b) => a + b.amount, 0)), byBranch };
  });
}


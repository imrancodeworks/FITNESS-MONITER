import { Prisma, type PrismaClient } from "@prisma/client";
import { istAddMonths, istMidnight, istDateKey } from "@/shared/ist-date";
import { prisma } from "@/backend/prisma";

type Db = PrismaClient | Prisma.TransactionClient;

export const EXPENSE_CATEGORIES = ["RENT", "ELECTRICITY_UTILITIES", "STAFF_SALARY", "EQUIPMENT_MAINTENANCE", "POS_INVENTORY", "MARKETING_ADS", "CLEANING_SUPPLIES", "OTHER"] as const;
export const EXPENSE_PAYMENT_MODES = ["CASH", "UPI", "BANK_TRANSFER", "CARD"] as const;
export type ExpenseCategoryValue = (typeof EXPENSE_CATEGORIES)[number];

export function parseProfitLossMonth(value: string | null | undefined, now = new Date()): string {
  if (value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return value;
  return istDateKey(now).slice(0, 7);
}

export function istMonthRange(month: string): { start: Date; end: Date } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Month must use YYYY-MM format.");
  const start = istMidnight(`${month}-01`);
  return { start, end: istAddMonths(start, 1) };
}

export interface ProfitLossTotals {
  month: string;
  revenue: number;
  membershipRevenue: number;
  ptRevenue: number;
  posRevenue: number;
  expenseTotal: number;
  operatingExpenseTotal: number;
  trainerBaseSalary: number;
  trainerCommissions: number;
  trainerPayroll: number;
  /** Staff salaries and all bonuses recorded in Payroll for the month. */
  staffPayroll: number;
  totalOutflow: number;
  netProfit: number;
  marginPct: number;
  pendingDues: number;
  previousNetProfit: number;
  momChangePct: number | null;
  expensesByCategory: Array<{ category: ExpenseCategoryValue; amount: number }>;
}

function numeric(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** All totals are tenant scoped and aggregated in PostgreSQL, with IST month boundaries. */
export async function getProfitLoss(gymId: string, month: string, db: Db = prisma): Promise<ProfitLossTotals> {
  const normalizedMonth = parseProfitLossMonth(month);
  const { start, end } = istMonthRange(normalizedMonth);
  const previousMonth = istDateKey(istAddMonths(start, -1)).slice(0, 7);
  const previousRange = istMonthRange(previousMonth);
  const [periods, categories, dues] = await Promise.all([
    db.$queryRaw<Array<{ period: string; membership: number | string; pt: number | string; pos: number | string; operating: number | string; salary: number | string; commission: number | string; staff: number | string }>>(Prisma.sql`
      WITH periods AS (
        SELECT 'current'::text AS period, ${normalizedMonth}::text AS month_key
        UNION ALL SELECT 'previous'::text, ${previousMonth}::text
      ),
      payment_totals AS (
        SELECT to_char(p."date" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month_key,
          SUM(p."amount") FILTER (WHERE p."ptPackageId" IS NULL) AS membership,
          SUM(p."amount") FILTER (WHERE p."ptPackageId" IS NOT NULL) AS pt
        FROM "Payment" p WHERE p."gymId"=${gymId} AND p."isReversed"=false AND p."date">=${previousRange.start} AND p."date"<${end}
        GROUP BY 1
      ),
      pos_totals AS (
        SELECT to_char(s."soldAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month_key, SUM(s."totalAmount") AS amount
        FROM "PosSale" s WHERE s."gymId"=${gymId} AND s."isReversed"=false AND s."soldAt">=${previousRange.start} AND s."soldAt"<${end}
        GROUP BY 1
      ),
      expense_totals AS (
        SELECT to_char(e."expenseDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month_key, SUM(e."amount") AS amount
        FROM "GymExpense" e WHERE e."gymId"=${gymId} AND e."isReversed"=false AND e."expenseDate">=${previousRange.start} AND e."expenseDate"<${end}
        GROUP BY 1
      ),
      commission_totals AS (
        SELECT to_char(l."sessionDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month_key, SUM(l."commissionAmount") AS amount
        FROM "PTSessionLog" l WHERE l."gymId"=${gymId} AND l."sessionDate">=${previousRange.start} AND l."sessionDate"<${end}
        GROUP BY 1
      ),
      staff_totals AS (
        SELECT r."month" AS month_key, SUM(r."bonus" + CASE WHEN r."payeeType"='STAFF' THEN r."baseSalary" ELSE 0 END) AS amount
        FROM "PayrollPayment" r WHERE r."gymId"=${gymId} AND r."month" IN (${normalizedMonth}, ${previousMonth})
        GROUP BY 1
      ),
      salaries AS (
        -- What Payroll paid for the month, plus the current salary of active trainers not yet paid.
        SELECT m.month_key,
          COALESCE((SELECT SUM(r."baseSalary") FROM "PayrollPayment" r WHERE r."gymId"=${gymId} AND r."payeeType"='TRAINER' AND r."month"=m.month_key), 0)
          + COALESCE((SELECT SUM(t."baseMonthlySalary") FROM "Trainer" t WHERE t."gymId"=${gymId} AND t."isActive"=true
              AND NOT EXISTS (SELECT 1 FROM "PayrollPayment" r WHERE r."gymId"=${gymId} AND r."payeeType"='TRAINER' AND r."payeeId"=t."id" AND r."month"=m.month_key)), 0) AS amount
        FROM periods m
      )
      SELECT p.period, COALESCE(pm.membership,0)::float8 AS membership, COALESCE(pm.pt,0)::float8 AS pt,
        COALESCE(sm.amount,0)::float8 AS pos, COALESCE(em.amount,0)::float8 AS operating,
        (SELECT sl.amount FROM salaries sl WHERE sl.month_key = p.month_key)::float8 AS salary, COALESCE(cm.amount,0)::float8 AS commission,
        COALESCE(st.amount,0)::float8 AS staff
      FROM periods p LEFT JOIN payment_totals pm USING (month_key) LEFT JOIN pos_totals sm USING (month_key)
        LEFT JOIN expense_totals em USING (month_key) LEFT JOIN commission_totals cm USING (month_key)
        LEFT JOIN staff_totals st USING (month_key)
    `),
    db.gymExpense.groupBy({
      by: ["category"], where: { gymId, isReversed: false, expenseDate: { gte: start, lt: end } },
      _sum: { amount: true },
    }),
    db.$queryRaw<Array<{ amount: number | string }>>(Prisma.sql`
      SELECT COALESCE(SUM(GREATEST(m."fee" + COALESCE(m."admissionFee", 0) - COALESCE(m."discount", 0) - COALESCE(paid.amount, 0), 0)), 0)::float8 AS amount
      FROM "Membership" m
      LEFT JOIN (
        SELECT a."membershipId", SUM(a."amount") AS amount
        FROM "PaymentAllocation" a
        JOIN "Payment" p ON p."id" = a."paymentId" AND p."gymId" = ${gymId} AND p."isReversed" = false
        WHERE EXISTS (SELECT 1 FROM "Membership" scoped WHERE scoped."id" = a."membershipId" AND scoped."gymId" = ${gymId})
        GROUP BY a."membershipId"
      ) paid ON paid."membershipId" = m."id"
      WHERE m."gymId" = ${gymId}
    `),
  ]);
  const current = periods.find((row) => row.period === "current");
  const previous = periods.find((row) => row.period === "previous");
  const membershipRevenue = numeric(current?.membership); const ptRevenue = numeric(current?.pt); const posRevenue = numeric(current?.pos);
  const operatingExpenseTotal = numeric(current?.operating); const trainerBaseSalary = numeric(current?.salary); const trainerCommissions = numeric(current?.commission);
  const revenue = membershipRevenue + ptRevenue + posRevenue; const trainerPayroll = trainerBaseSalary + trainerCommissions;
  const staffPayroll = numeric(current?.staff);
  const totalOutflow = operatingExpenseTotal + trainerPayroll + staffPayroll; const netProfit = revenue - totalOutflow;
  const previousNetProfit = numeric(previous?.membership) + numeric(previous?.pt) + numeric(previous?.pos) - numeric(previous?.operating) - numeric(previous?.salary) - numeric(previous?.commission) - numeric(previous?.staff);
  return {
    month: normalizedMonth, revenue, membershipRevenue, ptRevenue, posRevenue, expenseTotal: operatingExpenseTotal, operatingExpenseTotal,
    trainerBaseSalary, trainerCommissions, trainerPayroll, staffPayroll,
    totalOutflow, netProfit, marginPct: revenue > 0 ? (netProfit / revenue) * 100 : 0,
    pendingDues: numeric(dues[0]?.amount), previousNetProfit,
    momChangePct: previousNetProfit > 0 ? ((netProfit - previousNetProfit) / previousNetProfit) * 100 : null,
    expensesByCategory: categories.map((row) => ({ category: row.category, amount: row._sum.amount ?? 0 })),
  };
}

export interface TrendRow { month: string; revenue: number; expenses: number; netProfit: number; marginPct: number }

/** One grouped SQL query returns every month in the requested trend window. */
export async function getProfitLossTrend(gymId: string, month: string, count: 6 | 12, db: Db = prisma): Promise<TrendRow[]> {
  const { start: selectedStart } = istMonthRange(month);
  const start = istAddMonths(selectedStart, -(count - 1));
  const end = istAddMonths(selectedStart, 1);
  const rows = await db.$queryRaw<Array<{ month: string; revenue: number | string; expenses: number | string }>>(Prisma.sql`
    WITH months AS (
      SELECT series.month_wall
      FROM generate_series(${start}::timestamptz AT TIME ZONE 'Asia/Kolkata', ${selectedStart}::timestamptz AT TIME ZONE 'Asia/Kolkata', interval '1 month') AS series(month_wall)
    ),
    payment_month AS (
      SELECT date_trunc('month', p."date" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS month_wall,
             SUM(p."amount") AS amount
      FROM "Payment" p WHERE p."gymId" = ${gymId} AND p."isReversed" = false AND p."date" >= ${start} AND p."date" < ${end}
      GROUP BY 1
    ),
    pos_month AS (
      SELECT date_trunc('month', s."soldAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS month_wall,
             SUM(s."totalAmount") AS amount
      FROM "PosSale" s WHERE s."gymId" = ${gymId} AND s."isReversed" = false AND s."soldAt" >= ${start} AND s."soldAt" < ${end}
      GROUP BY 1
    ),
    expense_month AS (
      SELECT date_trunc('month', e."expenseDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS month_wall,
             SUM(e."amount") AS amount
      FROM "GymExpense" e WHERE e."gymId" = ${gymId} AND e."isReversed" = false AND e."expenseDate" >= ${start} AND e."expenseDate" < ${end}
      GROUP BY 1
    ),
    commission_month AS (
      SELECT date_trunc('month', l."sessionDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS month_wall,
             SUM(l."commissionAmount") AS amount
      FROM "PTSessionLog" l WHERE l."gymId" = ${gymId} AND l."sessionDate" >= ${start} AND l."sessionDate" < ${end}
      GROUP BY 1
    ),
    staff_month AS (
      SELECT r."month" AS month_key, SUM(r."bonus" + CASE WHEN r."payeeType" = 'STAFF' THEN r."baseSalary" ELSE 0 END) AS amount
      FROM "PayrollPayment" r WHERE r."gymId" = ${gymId}
      GROUP BY 1
    ),
    salary_month AS (
      SELECT to_char(mm.month_wall, 'YYYY-MM') AS month_key,
        COALESCE((SELECT SUM(r."baseSalary") FROM "PayrollPayment" r WHERE r."gymId" = ${gymId} AND r."payeeType" = 'TRAINER' AND r."month" = to_char(mm.month_wall, 'YYYY-MM')), 0)
        + COALESCE((SELECT SUM(t."baseMonthlySalary") FROM "Trainer" t WHERE t."gymId" = ${gymId} AND t."isActive" = true
            AND NOT EXISTS (SELECT 1 FROM "PayrollPayment" r WHERE r."gymId" = ${gymId} AND r."payeeType" = 'TRAINER' AND r."payeeId" = t."id" AND r."month" = to_char(mm.month_wall, 'YYYY-MM'))), 0) AS amount
      FROM months mm
    )
    SELECT to_char(m.month_wall, 'YYYY-MM') AS month,
      (COALESCE(pm.amount, 0) + COALESCE(sm.amount, 0))::float8 AS revenue,
      (COALESCE(em.amount, 0) + COALESCE(cm.amount, 0) + (SELECT sl.amount FROM salary_month sl WHERE sl.month_key = to_char(m.month_wall, 'YYYY-MM'))
        + COALESCE((SELECT st.amount FROM staff_month st WHERE st.month_key = to_char(m.month_wall, 'YYYY-MM')), 0))::float8 AS expenses
    FROM months m LEFT JOIN payment_month pm USING (month_wall) LEFT JOIN pos_month sm USING (month_wall)
      LEFT JOIN expense_month em USING (month_wall) LEFT JOIN commission_month cm USING (month_wall)
    ORDER BY m.month_wall
  `);
  return rows.map((row) => {
    const revenue = numeric(row.revenue); const expenses = numeric(row.expenses); const netProfit = revenue - expenses;
    return { month: row.month, revenue, expenses, netProfit, marginPct: revenue > 0 ? (netProfit / revenue) * 100 : 0 };
  });
}

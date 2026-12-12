import { NextResponse } from "next/server";
import { z } from "zod";
import { staffForRoute } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { guardFeatureForApi } from "@/backend/feature-flags";
import { prisma } from "@/backend/prisma";
import { getProfitLoss, istMonthRange, parseProfitLossMonth } from "@/backend/profit-loss";
import { writeAudit } from "@/backend/audit";
import { formatIst } from "@/shared/ist-date";
import { sanitizeSpreadsheetCell } from "@/backend/member-import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.strictObject({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const cell = (value: unknown) => `"${sanitizeSpreadsheetCell(value == null ? "" : String(value)).replace(/"/g, '""')}"`;

export async function GET(request: Request) {
  const auth = await staffForRoute("finance.view");
  if (!auth.ok) return auth.response;
  const gym = await getCurrentGym();
  const disabled = await guardFeatureForApi(gym.id, "profit_loss_erp");
  if (disabled) return disabled;
  const parsed = schema.safeParse({ month: new URL(request.url).searchParams.get("month") });
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Choose a valid YYYY-MM month." }, { status: 400 });
  const month = parseProfitLossMonth(parsed.data.month);
  const { start, end } = istMonthRange(month);
  const summary = await getProfitLoss(gym.id, month);
  await writeAudit(prisma, { gymId: gym.id, action: "PNL_EXPORTED", actor: { userId: auth.ctx.userId, role: auth.ctx.role }, entity: "GymExpense", details: { month, format: "csv" } });
  const lines = [
    ["Profit & Loss", month], ["Section", "Category", "Description", "Date", "Amount (INR)"],
    ["Revenue", "Memberships", "Membership payments collected", "", summary.membershipRevenue.toFixed(2)],
    ["Revenue", "Personal training", "PT payments collected", "", summary.ptRevenue.toFixed(2)],
    ["Revenue", "Micro-POS", "Counter sales collected", "", summary.posRevenue.toFixed(2)],
    ["Outflow", "Trainer payroll", "Base salaries", "", summary.trainerBaseSalary.toFixed(2)],
    ["Outflow", "Trainer payroll", "Session commissions", "", summary.trainerCommissions.toFixed(2)],
    ["Outflow", "Payroll", "Staff salaries and bonuses", "", summary.staffPayroll.toFixed(2)],
    ["Summary", "Total revenue", "", "", summary.revenue.toFixed(2)],
    ["Summary", "Total outflow", "Operating expenses and trainer payroll", "", summary.totalOutflow.toFixed(2)],
    ["Summary", summary.netProfit >= 0 ? "Net profit" : "Net loss", "", "", summary.netProfit.toFixed(2)],
    ["Summary", "Profit margin percent", "", "", summary.marginPct.toFixed(2)],
    ["Summary", "Pending membership dues", "", "", summary.pendingDues.toFixed(2)],
  ].map((row) => row.map(cell).join(","));
  let skip = 0;
  const maxRows = 5000;
  while (skip < maxRows) {
    const batch = await prisma.gymExpense.findMany({ where: { gymId: gym.id, expenseDate: { gte: start, lt: end } }, orderBy: [{ expenseDate: "asc" }, { id: "asc" }], skip, take: 100,
      select: { category: true, title: true, amount: true, expenseDate: true, paymentMode: true, isRecurringMonthly: true, isReversed: true } });
    if (!batch.length) break;
    for (const expense of batch) lines.push(["Operating expense", expense.category, `${expense.title}${expense.isRecurringMonthly ? " (recurring)" : ""}${expense.isReversed ? " (voided)" : ""} · ${expense.paymentMode}`, formatIst(expense.expenseDate, "yyyy-MM-dd"), expense.amount.toFixed(2)].map(cell).join(","));
    skip += batch.length;
    if (batch.length < 100) break;
  }
  return new NextResponse(`\uFEFF${lines.join("\r\n")}\r\n`, { headers: {
    "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename=profit-loss-${month}.csv`,
    "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff",
  } });
}

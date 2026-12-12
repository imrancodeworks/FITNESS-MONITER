import Link from "next/link";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { requireFeatureForPage } from "@/backend/feature-flags";
import { istMonthRange, parseProfitLossMonth, getProfitLoss, getProfitLossTrend, EXPENSE_CATEGORIES, type TrendRow } from "@/backend/profit-loss";
import { prisma } from "@/backend/prisma";
import { recordGymExpense, voidGymExpense } from "@/backend/actions/profit-loss";
import PrintButton from "@/frontend/components/PrintButton";

const paramsSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(), trend: z.enum(["6", "12"]).optional(), page: z.string().regex(/^\d{1,6}$/).optional() });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const expenseDateFormat = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const label: Record<string, string> = { RENT: "Rent", ELECTRICITY_UTILITIES: "Electricity & utilities", STAFF_SALARY: "Staff salaries", EQUIPMENT_MAINTENANCE: "Equipment maintenance", POS_INVENTORY: "POS inventory", MARKETING_ADS: "Marketing & ads", CLEANING_SUPPLIES: "Cleaning supplies", OTHER: "Other" };
function monthTitle(month: string) { const [year, m] = month.split("-").map(Number); return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year!, m! - 1, 1))); }
function Metric({ title, value, color, detail }: { title: string; value: string; color: string; detail?: string }) {
  return <article className="rounded-xl border bg-card p-5 shadow-card" style={{ borderTop: `3px solid ${color}` }}><p className="text-sm text-muted-foreground">{title}</p><p className="mt-2 text-2xl font-bold tabular" style={{ color }}>{value}</p>{detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}</article>;
}

function TrendChart({ rows }: { rows: TrendRow[] }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.revenue, r.expenses, Math.abs(r.netProfit))));
  const width = 760; const height = 230; const group = width / rows.length;
  return <div className="overflow-x-auto"><svg role="img" aria-label="Monthly revenue, expenses, and net profit" viewBox={`0 0 ${width} ${height}`} className="h-56 min-w-[620px] w-full">
    {rows.map((row, i) => { const x = group * i + group * 0.2; const base = height - 32; const barW = Math.min(22, group * 0.22); const rh = row.revenue / max * 160; const eh = row.expenses / max * 160; const nh = Math.abs(row.netProfit) / max * 60; return <g key={row.month}>
      <rect x={x} y={base-rh} width={barW} height={rh} rx="4" fill="#FF5733"><title>{`${row.month} revenue ${money.format(row.revenue)}`}</title></rect>
      <rect x={x+barW+4} y={base-eh} width={barW} height={eh} rx="4" fill="#C70039"><title>{`${row.month} expenses ${money.format(row.expenses)}`}</title></rect>
      <circle cx={x+barW+barW+12} cy={row.netProfit >= 0 ? base-nh-3 : base-3} r="5" fill={row.netProfit >= 0 ? "#DAF7A6" : "#C70039"}><title>{`${row.month} net profit ${money.format(row.netProfit)}`}</title></circle>
      <text x={group*i+group/2} y={height-8} textAnchor="middle" fill="#B0BEC5" fontSize="11">{row.month.slice(5)}</text>
    </g>; })}
  </svg><div className="flex gap-4 text-xs text-muted-foreground"><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#FF5733]"/>Revenue</span><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#C70039]"/>Expenses</span><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#DAF7A6]"/>Net profit / loss</span></div></div>;
}

export default async function ProfitLossPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePageCapability("finance.view");
  const gym = await getCurrentGym();
  await requireFeatureForPage(gym.id, "profit_loss_erp");
  const raw = await searchParams;
  const parsed = paramsSchema.safeParse({ month: typeof raw.month === "string" ? raw.month : undefined, trend: typeof raw.trend === "string" ? raw.trend : undefined, page: typeof raw.page === "string" ? raw.page : undefined });
  const month = parseProfitLossMonth(parsed.success ? parsed.data.month : undefined);
  const trendCount: 6 | 12 = parsed.success && parsed.data.trend === "12" ? 12 : 6;
  const page = parsed.success && /^\d+$/.test(parsed.data.page ?? "") ? Math.max(1, Math.min(1_000_000, Number(parsed.data.page))) : 1;
  const { start, end } = istMonthRange(month);
  const [summary, trend, expenses, count] = await Promise.all([
    getProfitLoss(gym.id, month), getProfitLossTrend(gym.id, month, trendCount),
    prisma.gymExpense.findMany({ where: { gymId: gym.id, expenseDate: { gte: start, lt: end } }, orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }, { id: "desc" }], skip: (page-1)*25, take: 25,
      select: { id: true, category: true, title: true, amount: true, paymentMode: true, expenseDate: true, isRecurringMonthly: true, isReversed: true, notes: true } }),
    prisma.gymExpense.count({ where: { gymId: gym.id, expenseDate: { gte: start, lt: end } } }),
  ]);
  const summaryLine = `${summary.netProfit >= 0 ? "Net profit" : "Net loss"} of ${money.format(Math.abs(summary.netProfit))} (${summary.marginPct.toFixed(1)}% margin) in ${monthTitle(month)}${summary.momChangePct === null ? "" : ` — ${summary.momChangePct >= 0 ? "up" : "down"} ${Math.abs(summary.momChangePct).toFixed(1)}% vs last month`}. Collecting ${money.format(summary.pendingDues)} in pending membership dues would raise the result to ${money.format(summary.netProfit + summary.pendingDues)}.`;
  const totalPages = Math.max(1, Math.ceil(count/25));
  const expenseMax = Math.max(1, ...summary.expensesByCategory.map((x) => x.amount));
  return <main className="mx-auto max-w-7xl space-y-6 p-4 md:p-8 print-sheet">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm font-semibold uppercase tracking-wider text-[#FF5733]">Owner finance center</p><h1 className="mt-1 text-3xl font-bold">Monthly Profit &amp; Loss</h1><p className="mt-1 text-sm text-muted-foreground">Collected income minus operating costs and earned trainer pay.</p></div>
      <div className="flex flex-wrap items-center gap-2 no-print"><form><label className="sr-only" htmlFor="month">Report month</label><input id="month" name="month" type="month" defaultValue={month} className="rounded-lg border border-border bg-muted px-3 py-2"/><input type="hidden" name="trend" value={trendCount}/><button className="rounded-lg bg-brand-500 px-4 py-2 font-semibold text-[#18232E]">View month</button></form><a href={`/api/export/profit-loss?month=${month}`} className="rounded-lg border border-border px-4 py-2 text-sm">Download CSV</a><PrintButton/></div>
    </header>
    <p className="rounded-xl border border-[#DAF7A6]/40 bg-[#DAF7A6]/10 p-4 text-sm leading-6">{summaryLine}</p>
    <section aria-label="Monthly financial summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
      <Metric title="Total collected" value={money.format(summary.revenue)} color="#FF5733" detail={`Membership ${money.format(summary.membershipRevenue)} · PT ${money.format(summary.ptRevenue)} · POS ${money.format(summary.posRevenue)}`}/>
      <Metric title="Total expenses" value={money.format(summary.totalOutflow)} color="#FF7597" detail={`Operating ${money.format(summary.expenseTotal)} · trainer payroll ${money.format(summary.trainerPayroll)} · staff & bonus ${money.format(summary.staffPayroll)}`}/>
      <Metric title={summary.netProfit >= 0 ? "Net profit" : "Net loss"} value={`${summary.netProfit < 0 ? "−" : ""}${money.format(Math.abs(summary.netProfit))}`} color={summary.netProfit >= 0 ? "#DAF7A6" : "#FF7597"} detail={`Base salary ${money.format(summary.trainerBaseSalary)} + session commission ${money.format(summary.trainerCommissions)}`}/>
      <Metric title="Profit margin" value={`${summary.marginPct.toFixed(1)}%`} color="#FFC300" detail={`Pending membership dues: ${money.format(summary.pendingDues)}`}/>
    </section>
    <section className="grid gap-5 xl:grid-cols-[2fr_1fr] [&>*]:min-w-0">
      <article className="rounded-xl border border-border bg-card p-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold">Revenue vs expenses</h2><p className="text-xs text-muted-foreground">Monthly collections, costs and profit trend</p></div><div className="no-print flex gap-2"><Link prefetch={false} className="rounded border border-border px-3 py-1 text-sm" href={`?month=${month}&trend=6`}>6 months</Link><Link prefetch={false} className="rounded border border-border px-3 py-1 text-sm" href={`?month=${month}&trend=12`}>12 months</Link></div></div><TrendChart rows={trend}/></article>
      <article className="rounded-xl border border-border bg-card p-5"><h2 className="text-lg font-semibold">Where your money went</h2><div className="mt-4 space-y-3">{EXPENSE_CATEGORIES.map((category) => { const amount=summary.expensesByCategory.find((x)=>x.category===category)?.amount??0; return <div key={category}><div className="mb-1 flex justify-between gap-2 text-sm"><span>{label[category]}</span><span className="tabular text-muted-foreground">{money.format(amount)}</span></div><div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full rounded bg-[#C70039]" style={{width:`${Math.min(100,amount/expenseMax*100)}%`}}/></div></div>; })}</div><h3 className="mt-6 text-sm font-semibold">Revenue mix</h3><div className="mt-2 space-y-1 text-sm"><p><span className="text-[#FF5733]">●</span> Memberships {money.format(summary.membershipRevenue)}</p><p><span className="text-[#FFC300]">●</span> PT {money.format(summary.ptRevenue)}</p><p><span className="text-[#DAF7A6]">●</span> Micro-POS {money.format(summary.posRevenue)}</p></div><p className="mt-4 text-xs text-muted-foreground">Trainer salary and session commission come from trainer payroll records. Use Staff salaries above for other staff to avoid double counting.</p></article>
    </section>
    <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
      <article className="overflow-hidden rounded-xl border border-border bg-card"><div className="flex items-center justify-between gap-2 border-b border-border p-5"><div><h2 className="text-lg font-semibold">Expense ledger</h2><p className="text-xs text-muted-foreground">{monthTitle(month)} · {count} entries · page {page} of {totalPages}</p></div><div className="no-print flex gap-2"><Link prefetch={false} aria-disabled={page<=1} href={`?month=${month}&trend=${trendCount}&page=${Math.max(1,page-1)}`} className="rounded border border-border px-3 py-1 text-sm">Previous</Link><Link prefetch={false} aria-disabled={page>=totalPages} href={`?month=${month}&trend=${trendCount}&page=${Math.min(totalPages,page+1)}`} className="rounded border border-border px-3 py-1 text-sm">Next</Link></div></div><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-[#223140] text-muted-foreground"><tr><th className="p-3">Date</th><th className="p-3">Expense</th><th className="p-3">Category</th><th className="p-3 text-right">Amount</th><th className="p-3">Status</th><th className="p-3 no-print">Action</th></tr></thead><tbody>{expenses.map((expense)=><tr key={expense.id} className="border-t border-border/60"><td className="whitespace-nowrap p-3">{expenseDateFormat.format(expense.expenseDate)}</td><td className="p-3">{expense.title}{expense.isRecurringMonthly&&<span className="ml-2 text-xs text-muted-foreground">Monthly</span>}</td><td className="p-3">{label[expense.category]}</td><td className="p-3 text-right tabular">{money.format(expense.amount)}</td><td className="p-3">{expense.isReversed?<span className="text-[#FF7597]">Voided</span>:<span className="text-[#DAF7A6]">Recorded</span>}</td><td className="p-3 no-print">{!expense.isReversed&&<form action={voidGymExpense}><input type="hidden" name="id" value={expense.id}/><input type="hidden" name="month" value={month}/><button className="text-xs text-[#FF7597] underline">Void</button></form>}</td></tr>)}</tbody></table></div><p className="border-t border-border p-3 text-xs text-muted-foreground">Cash expenses appear here and in P&amp;L only; cash-close expected inflows remain unchanged.</p></article>
      <article className="rounded-xl border border-border bg-card p-5 no-print"><h2 className="text-lg font-semibold">Add an expense</h2><p className="mb-4 text-xs text-muted-foreground">Saved with an audit record. Repeated submissions are idempotent.</p><form action={recordGymExpense} className="space-y-3"><input type="hidden" name="month" value={month}/><input type="hidden" name="idempotencyKey" value={randomUUID()}/><label className="block text-sm">Title<input required name="title" maxLength={120} className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2" placeholder="Rent, power bill…"/></label><label className="block text-sm">Category<select name="category" className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2">{EXPENSE_CATEGORIES.map((category)=><option key={category} value={category}>{label[category]}</option>)}</select></label><label className="block text-sm">Amount (₹)<input required name="amount" type="number" step="0.01" min="0.01" max="100000000" className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"/></label><div className="grid grid-cols-2 gap-3"><label className="block text-sm">Paid via<select name="paymentMode" className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2">{["CASH","UPI","BANK_TRANSFER","CARD"].map((mode)=><option key={mode} value={mode}>{mode.replace("_"," ")}</option>)}</select></label><label className="block text-sm">Date<input required name="expenseDate" type="date" defaultValue={`${month}-01`} className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"/></label></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isRecurringMonthly" value="true"/> Recurs monthly</label><input type="hidden" name="isRecurringMonthly" value="false"/><label className="block text-sm">Notes<textarea name="notes" maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"/></label><button className="w-full rounded-lg bg-brand-500 px-4 py-2.5 font-semibold text-[#18232E]">Record expense</button></form></article>
    </section>
  </main>;
}

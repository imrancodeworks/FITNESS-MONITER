import { connection } from "next/server";
import { Info } from "lucide-react";
import { getCurrentGym } from "@/lib/gym";
import { requirePageCapability } from "@/lib/auth-guard";
import { formatINR, round2 } from "@/lib/payments";
import { istMonthRange, recentMonths, trainerMonthStats } from "@/lib/trainer-stats";
import PayrollControls from "@/components/trainers/PayrollControls";
import { requireFeatureForPage } from "@/lib/feature-flags";

export default async function TrainerPayrollPage({ searchParams }: PageProps<"/reports/trainers">) {
  await connection();
  await requirePageCapability("payroll.view");
  const sp = await searchParams;
  const gym = await getCurrentGym();
  await requireFeatureForPage(gym.id, "trainer_payroll");
  const range = istMonthRange(typeof sp.month === "string" ? sp.month : undefined);
  const rows = await trainerMonthStats(gym.id, range);
  const months = recentMonths(12).map((m) => ({ key: m.key, label: m.label }));
  if (!months.some((m) => m.key === range.key)) months.push({ key: range.key, label: range.label });

  const total = (f: (r: (typeof rows)[number]) => number) => round2(rows.reduce((a, r) => a + f(r), 0));
  const basePaid = (r: (typeof rows)[number]) => (r.isActive ? r.baseSalary : 0);

  return (
    <div className="print-sheet mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="hidden text-sm font-semibold print:block">{gym.name}</p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Trainer Payroll &amp; Commission</h1>
          <p className="mt-1 text-sm text-slate-400">Salary sheet for {range.label}</p>
        </div>
        <PayrollControls months={months} current={range.key} />
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 print:hidden">
        {[
          { label: "Base salaries", value: formatINR(total(basePaid)) },
          { label: "PT revenue", value: formatINR(total((r) => r.packageRevenue)) },
          { label: "Commission earned", value: formatINR(total((r) => r.commissionEarned)) },
          { label: "Total payout", value: formatINR(total((r) => r.netPayout)) },
        ].map((s) => (
          <div key={s.label} className="card-surface p-4">
            <p className="text-[11px] tracking-wider text-slate-500 uppercase">{s.label}</p>
            <p className="mt-1 text-xl font-bold text-slate-100 tabular">{s.value}</p>
          </div>
        ))}
      </div>

      <section className="card-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="border-b border-slate-800 bg-slate-900/50 text-xs tracking-wider text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3 font-medium">Trainer</th>
                <th className="px-5 py-3 text-right font-medium">Base salary</th>
                <th className="px-5 py-3 text-right font-medium">PT sessions done</th>
                <th className="px-5 py-3 text-right font-medium">PT package revenue</th>
                <th className="px-5 py-3 text-right font-medium">PT fees collected</th>
                <th className="px-5 py-3 text-right font-medium">Commission earned</th>
                <th className="px-5 py-3 text-right font-medium">Net payout</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    No trainers or PT activity for {range.label}.
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.trainerId}>
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-100">
                      {r.name}
                      {!r.isActive && <span className="ml-2 text-xs font-normal text-slate-500">(inactive)</span>}
                    </div>
                    <div className="text-xs text-slate-500">{r.commissionPercent}% PT commission</div>
                  </td>
                  <td className="px-5 py-3 text-right text-slate-300 tabular">{formatINR(basePaid(r))}</td>
                  <td className="px-5 py-3 text-right text-slate-300 tabular">{r.sessionsCompleted}</td>
                  <td className="px-5 py-3 text-right text-slate-300 tabular">
                    {formatINR(r.packageRevenue)}
                    <div className="text-[11px] text-slate-500">{r.packagesSold} sold</div>
                  </td>
                  <td className="px-5 py-3 text-right text-slate-300 tabular">{formatINR(r.ptCollected)}</td>
                  <td className="px-5 py-3 text-right font-medium text-emerald-300 tabular">{formatINR(r.commissionEarned)}</td>
                  <td className="px-5 py-3 text-right font-bold text-slate-100 tabular">{formatINR(r.netPayout)}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="border-t-2 border-slate-700 font-semibold">
                <tr>
                  <td className="px-5 py-3 text-slate-200">Total</td>
                  <td className="px-5 py-3 text-right tabular">{formatINR(total(basePaid))}</td>
                  <td className="px-5 py-3 text-right tabular">{total((r) => r.sessionsCompleted)}</td>
                  <td className="px-5 py-3 text-right tabular">{formatINR(total((r) => r.packageRevenue))}</td>
                  <td className="px-5 py-3 text-right tabular">{formatINR(total((r) => r.ptCollected))}</td>
                  <td className="px-5 py-3 text-right text-emerald-300 tabular">{formatINR(total((r) => r.commissionEarned))}</td>
                  <td className="px-5 py-3 text-right text-white tabular">{formatINR(total((r) => r.netPayout))}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <p className="flex items-start gap-2 text-xs text-slate-500">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Commission is credited per PT session delivered in the month (package commission ÷ sessions), so cancelled or unused
        sessions are never paid out. PT package revenue counts packages that started in the month.
      </p>
    </div>
  );
}

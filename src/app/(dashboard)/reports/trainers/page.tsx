import { connection } from "next/server";
import { getCurrentGym } from "@/backend/gym";
import { requirePageCapability } from "@/backend/auth-guard";
import { istMonthRange, recentMonths } from "@/backend/trainer-stats";
import { getPayroll } from "@/backend/payroll";
import { getGymSettings } from "@/backend/gym-settings";
import { requireFeatureForPage } from "@/backend/feature-flags";
import { can } from "@/shared/permissions";
import PayrollControls from "@/frontend/components/trainers/PayrollControls";
import PayrollSheet from "@/frontend/components/trainers/PayrollSheet";

export default async function PayrollPage({ searchParams }: PageProps<"/reports/trainers">) {
  await connection();
  const ctx = await requirePageCapability("payroll.view");
  const sp = await searchParams;
  const gym = await getCurrentGym();
  await requireFeatureForPage(gym.id, "trainer_payroll");
  const range = istMonthRange(typeof sp.month === "string" ? sp.month : undefined);
  const [rows, settings] = await Promise.all([getPayroll(gym.id, range), getGymSettings(gym.id)]);
  const thisMonth = istMonthRange(undefined).key;
  const months = recentMonths(12).map((m) => ({ key: m.key, label: m.label }));
  if (!months.some((m) => m.key === range.key)) months.push({ key: range.key, label: range.label });

  return (
    <div className="print-sheet mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="hidden text-sm font-semibold print:block">{gym.name}</p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Payroll</h1>
          <p className="mt-1 text-sm text-slate-300">Salary, PT commission and bonus for trainers and staff · {range.label}</p>
        </div>
        <PayrollControls months={months} current={range.key} />
      </div>
      <PayrollSheet
        key={range.key}
        month={range.key}
        monthLabel={range.label}
        rows={rows}
        canRun={can(ctx, "staff.manage") && range.key <= thisMonth}
        defaultBonus={Number(settings.payrollBonusAmount) || 0}
        defaultBonusNote={settings.payrollBonusLabel ?? ""}
      />
    </div>
  );
}

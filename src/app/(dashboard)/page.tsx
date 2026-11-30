import { getCurrentGym } from "@/lib/gym";
import { prisma } from "@/lib/prisma";
import { 
  Users, 
  UserCheck, 
  CheckCircle2, 
  AlertCircle, 
  AlertTriangle, 
  XCircle, 
  Banknote,
  Plus,
  Clock,
  Calendar
} from "lucide-react";
import Link from "next/link";
import { addDays } from "date-fns";
import { connection } from "next/server";
import { requirePageCapability } from "@/lib/auth-guard";
import { can } from "@/lib/permissions";
import { expiryWarningDaysFor } from "@/lib/gym-settings";
import MoneyLostMeter from "@/components/dashboard/MoneyLostMeter";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { getMoneyLostSummary, type MoneyLostSummary } from "@/lib/retention";
import { istEndOfDay } from "@/lib/ist-date";
import OnboardingTasksWidget from "@/components/member/OnboardingTasksWidget";

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const showFinance = can(ctx.role, "finance.view");
  const gym = await getCurrentGym();
  const now = new Date();
  const onboardingEnabled = await isFeatureEnabled(gym.id, "beginner_onboarding");
  const taskPage = Math.max(1, Number((await searchParams).onboardingPage ?? 1) || 1);
  const taskCount = onboardingEnabled ? await prisma.onboardingMilestone.count({ where: { gymId: gym.id, status: "PENDING", dueDate: { lte: istEndOfDay(now) } } }) : 0;
  const taskPages = Math.max(1, Math.ceil(taskCount / 8));
  const onboardingRows = onboardingEnabled ? await prisma.onboardingMilestone.findMany({ where: { gymId: gym.id, status: "PENDING", dueDate: { lte: istEndOfDay(now) } }, orderBy: { dueDate: "asc" }, skip: (Math.min(taskPage, taskPages) - 1) * 8, take: 8, include: { member: { select: { id: true, fullName: true } } } }) : [];
  
  // Read expiry warning days from settings (fallback to 7)
  const warningDays = await expiryWarningDaysFor(gym.id);
  const warningDate = addDays(now, warningDays);

  const [
    totalMembers,
    activeCount,
    expiringSoonCount,
    expiredCount,
    notStartedCount,
    totalPayments,
    paymentStatsRows,
  ] = await Promise.all([
    prisma.member.count({ where: { gymId: gym.id, isArchived: false } }),
    prisma.membership.count({
      where: { gymId: gym.id, startDate: { lte: now }, endDate: { gt: warningDate } },
    }),
    prisma.membership.count({
      where: { gymId: gym.id, startDate: { lte: now }, endDate: { gte: now, lte: warningDate } },
    }),
    prisma.membership.count({
      where: { gymId: gym.id, endDate: { lt: now } },
    }),
    prisma.membership.count({
      where: { gymId: gym.id, startDate: { gt: now } },
    }),
    prisma.payment.aggregate({
      where: { gymId: gym.id, isReversed: false },
      _sum: { amount: true },
    }),
    prisma.$queryRaw<{
      outstandingTotal: number;
      fullyPaidCount: number;
      partiallyPaidCount: number;
      unpaidCount: number;
    }[]>`
      SELECT
        COALESCE(SUM(GREATEST(0, (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) - COALESCE(alloc.paid, 0))), 0)::float AS "outstandingTotal",
        COUNT(CASE WHEN (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) - COALESCE(alloc.paid, 0) <= 0 THEN 1 END)::int AS "fullyPaidCount",
        COUNT(CASE WHEN COALESCE(alloc.paid, 0) > 0 AND (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) - COALESCE(alloc.paid, 0) > 0 THEN 1 END)::int AS "partiallyPaidCount",
        COUNT(CASE WHEN COALESCE(alloc.paid, 0) = 0 AND (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) > 0 THEN 1 END)::int AS "unpaidCount"
      FROM "Membership" m
      LEFT JOIN (
        SELECT pa."membershipId", SUM(pa.amount) AS paid
        FROM "PaymentAllocation" pa
        JOIN "Payment" p ON p.id = pa."paymentId"
        WHERE p."isReversed" = false AND p."gymId" = ${gym.id}
        GROUP BY pa."membershipId"
      ) alloc ON alloc."membershipId" = m.id
      WHERE m."gymId" = ${gym.id}`,
  ]);

  const pStats = paymentStatsRows[0] ?? {
    outstandingTotal: 0,
    fullyPaidCount: 0,
    partiallyPaidCount: 0,
    unpaidCount: 0,
  };

  const outstandingPaymentsTotal = pStats.outstandingTotal;
  const fullyPaidCount = pStats.fullyPaidCount;
  const partiallyPaidCount = pStats.partiallyPaidCount;
  const unpaidCount = pStats.unpaidCount;

  let moneyLostData: MoneyLostSummary | null = null;
  if (showFinance) {
    const retentionEnabled = await isFeatureEnabled(gym.id, "retention_radar");
    if (retentionEnabled) {
      moneyLostData = await getMoneyLostSummary(gym.id);
    }
  }

  const mainStats = [
    { name: "Total Members", value: totalMembers, icon: Users, color: "text-blue-500", href: "/members" },
    { name: "Active Memberships", value: activeCount + expiringSoonCount, icon: UserCheck, color: "text-brand-500", href: "/members" },
    { name: "Expiring Soon", value: expiringSoonCount, icon: AlertTriangle, color: "text-amber-500", href: "/expiring-soon" },
    { name: "Expired Memberships", value: expiredCount, icon: XCircle, color: "text-zinc-500", href: "/members" },
    { name: "Outstanding Payments", value: `₹${outstandingPaymentsTotal.toLocaleString('en-IN')}`, icon: AlertCircle, color: "text-rose-500", href: "/unpaid" },
    // Overall revenue is hidden from front desk (manager / owner only).
    ...(showFinance
      ? [{ name: "Total Collections", value: `₹${(totalPayments._sum.amount || 0).toLocaleString('en-IN')}`, icon: Banknote, color: "text-emerald-500", href: "/reports" }]
      : []),
  ];

  const paymentStats = [
    { name: "Fully Paid", value: fullyPaidCount, icon: CheckCircle2, color: "text-emerald-500", href: "/members" },
    { name: "Partially Paid", value: partiallyPaidCount, icon: Clock, color: "text-amber-500", href: "/partially-paid" },
    { name: "Unpaid", value: unpaidCount, icon: AlertCircle, color: "text-rose-500", href: "/unpaid" },
  ];

  const membershipStats = [
    { name: "Active", value: activeCount, icon: Calendar, color: "text-brand-500", href: "/members" },
    { name: "Expiring Soon", value: expiringSoonCount, icon: AlertTriangle, color: "text-amber-500", href: "/expiring-soon" },
    { name: "Expired", value: expiredCount, icon: XCircle, color: "text-zinc-500", href: "/members" },
    { name: "Not Yet Started", value: notStartedCount, icon: Clock, color: "text-blue-500", href: "/members" },
  ];

  const renderCards = (stats: Array<{ name: string; value: number | string; icon: React.ElementType; color: string; href: string }>) => (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {stats.map((stat) => (
        <Link key={stat.name} href={stat.href} className="block group">
          <div className="rounded-xl border border-border bg-card text-card-foreground shadow-sm transition-all hover:shadow-md hover:border-brand-500/50">
            <div className="p-6 flex flex-row items-center justify-between space-y-0 pb-2">
              <h3 className="tracking-tight text-sm font-medium">{stat.name}</h3>
              <stat.icon className={`h-4 w-4 ${stat.color}`} />
            </div>
            <div className="p-6 pt-0">
              <div className="text-2xl font-bold">{stat.value}</div>
            </div>
          </div>
        </Link>
      ))}
    </div>
  );

  return (
    <div className="space-y-8">
      {onboardingEnabled && <OnboardingTasksWidget rows={onboardingRows} page={Math.min(taskPage, taskPages)} totalPages={taskPages} />}
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Dashboard Overview</h1>
        <Link 
          href="/members/new"
          className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none ring-offset-background bg-brand-500 text-white hover:bg-brand-600 h-10 py-2 px-4"
        >
          <Plus className="mr-2 h-4 w-4" />
          Add Member
        </Link>
      </div>

      {showFinance && moneyLostData && (
        <section>
          <MoneyLostMeter data={moneyLostData} />
        </section>
      )}

      <section>
        <h2 className="text-xl font-semibold mb-4">Summary</h2>
        {renderCards(mainStats)}
      </section>

      <section>
        <h2 className="text-xl font-semibold mb-4">Payment Status</h2>
        {renderCards(paymentStats)}
      </section>

      <section>
        <h2 className="text-xl font-semibold mb-4">Membership Status</h2>
        {renderCards(membershipStats)}
      </section>
    </div>
  );
}

import { getCurrentGym } from "@/backend/gym";
import { prisma } from "@/backend/prisma";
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
import { connection } from "next/server";
import { requirePageCapability } from "@/backend/auth-guard";
import { can } from "@/shared/permissions";
import { expiryWarningDaysFor } from "@/backend/gym-settings";
import MoneyLostMeter from "@/frontend/components/dashboard/MoneyLostMeter";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { getMoneyLostSummary } from "@/backend/retention";
import { istEndOfDay, istStartOfDay, istAddDays } from "@/shared/ist-date";
import OnboardingTasksWidget from "@/frontend/components/member/OnboardingTasksWidget";

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const showFinance = can(ctx, "finance.view");
  const gym = await getCurrentGym();
  const now = new Date();
  // A plan is valid for the whole of its end date (stored as that day's midnight IST).
  const today = istStartOfDay(now);
  const [onboardingEnabled, warningDays, retentionEnabled, params] = await Promise.all([
    isFeatureEnabled(gym.id, "beginner_onboarding"),
    expiryWarningDaysFor(gym.id),
    showFinance ? isFeatureEnabled(gym.id, "retention_radar") : Promise.resolve(false),
    searchParams,
  ]);
  const taskPage = Math.max(1, Number(params.onboardingPage ?? 1) || 1);
  const [dashboardRows, taskCount, onboardingRows, moneyLostData] = await Promise.all([
    prisma.$queryRaw<Array<{
      totalMembers: number; activeCount: number; expiringSoonCount: number; expiredCount: number; notStartedCount: number;
      totalPayments: number; outstandingTotal: number; fullyPaidCount: number; partiallyPaidCount: number; unpaidCount: number;
    }>>`
      WITH allocated AS (
        SELECT pa."membershipId", SUM(pa.amount) AS paid
        FROM "PaymentAllocation" pa
        JOIN "Payment" p ON p.id = pa."paymentId" AND p."gymId" = ${gym.id} AND p."isReversed" = false
        WHERE EXISTS (SELECT 1 FROM "Membership" scoped WHERE scoped.id = pa."membershipId" AND scoped."gymId" = ${gym.id})
        GROUP BY pa."membershipId"
      ), member_stats AS (
        SELECT COUNT(*)::int AS "totalMembers" FROM "Member"
        WHERE "gymId" = ${gym.id} AND "isArchived" = false
      ), owned AS (
        SELECT m."memberId", m."startDate", m."endDate",
          m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0) AS due, COALESCE(a.paid, 0) AS paid
        FROM "Membership" m
        JOIN "Member" mem ON mem.id = m."memberId" AND mem."isArchived" = false
        LEFT JOIN allocated a ON a."membershipId" = m.id
        WHERE m."gymId" = ${gym.id}
      ), per_member AS (
        -- One row per member, so a renewal never counts the same person twice.
        SELECT "memberId",
          BOOL_OR("startDate" <= ${now} AND "endDate" >= ${today}) AS running,
          MAX("endDate") AS last_day,
          BOOL_OR("startDate" > ${now}) AS booked
        FROM owned GROUP BY "memberId"
      ), membership_stats AS (
        SELECT
          (SELECT COUNT(*) FROM per_member WHERE running AND last_day > ${istAddDays(today, warningDays)})::int AS "activeCount",
          (SELECT COUNT(*) FROM per_member WHERE running AND last_day <= ${istAddDays(today, warningDays)})::int AS "expiringSoonCount",
          (SELECT COUNT(*) FROM per_member WHERE last_day < ${today})::int AS "expiredCount",
          (SELECT COUNT(*) FROM per_member WHERE booked AND NOT running)::int AS "notStartedCount",
          COALESCE(SUM(GREATEST(0, due - paid)), 0)::float8 AS "outstandingTotal",
          COUNT(*) FILTER (WHERE due - paid <= 0)::int AS "fullyPaidCount",
          COUNT(*) FILTER (WHERE paid > 0 AND due - paid > 0)::int AS "partiallyPaidCount",
          COUNT(*) FILTER (WHERE paid = 0 AND due > 0)::int AS "unpaidCount"
        FROM owned
      )
      SELECT member_stats."totalMembers", membership_stats.*,
        CASE WHEN ${showFinance}::boolean THEN
          COALESCE((SELECT SUM(p.amount) FROM "Payment" p WHERE p."gymId" = ${gym.id} AND p."isReversed" = false), 0)::float8
        ELSE 0::float8 END AS "totalPayments"
      FROM member_stats CROSS JOIN membership_stats
    `,
    onboardingEnabled ? prisma.onboardingMilestone.count({ where: { gymId: gym.id, status: "PENDING", dueDate: { lte: istEndOfDay(now) } } }) : Promise.resolve(0),
    onboardingEnabled ? prisma.onboardingMilestone.findMany({ where: { gymId: gym.id, status: "PENDING", dueDate: { lte: istEndOfDay(now) } }, orderBy: { dueDate: "asc" }, skip: (taskPage - 1) * 8, take: 8, select: { id: true, title: true, dayNumber: true, dueDate: true, member: { select: { id: true, fullName: true } } } }) : Promise.resolve([]),
    showFinance && retentionEnabled ? getMoneyLostSummary(gym.id) : Promise.resolve(null),
  ]);
  const stats = dashboardRows[0];
  const totalMembers = stats?.totalMembers ?? 0;
  const activeCount = stats?.activeCount ?? 0;
  const expiringSoonCount = stats?.expiringSoonCount ?? 0;
  const expiredCount = stats?.expiredCount ?? 0;
  const notStartedCount = stats?.notStartedCount ?? 0;
  const totalPayments = stats?.totalPayments ?? 0;
  const outstandingPaymentsTotal = stats?.outstandingTotal ?? 0;
  const fullyPaidCount = stats?.fullyPaidCount ?? 0;
  const partiallyPaidCount = stats?.partiallyPaidCount ?? 0;
  const unpaidCount = stats?.unpaidCount ?? 0;
  const taskPages = Math.max(1, Math.ceil(taskCount / 8));

  const mainStats = [
    { name: "Total Members", value: totalMembers, icon: Users, color: "text-blue-500", href: "/members" },
    { name: "Active Memberships", value: activeCount + expiringSoonCount, icon: UserCheck, color: "text-brand-500", href: "/members" },
    { name: "Expiring Soon", value: expiringSoonCount, icon: AlertTriangle, color: "text-amber-500", href: "/expiring-soon" },
    { name: "Expired Memberships", value: expiredCount, icon: XCircle, color: "text-zinc-500", href: "/members" },
    { name: "Outstanding Payments", value: `₹${outstandingPaymentsTotal.toLocaleString('en-IN')}`, icon: AlertCircle, color: "text-rose-500", href: "/unpaid" },
    // Overall revenue is hidden from front desk (manager / owner only).
    ...(showFinance
      ? [{ name: "Total Collections", value: `₹${totalPayments.toLocaleString('en-IN')}`, icon: Banknote, color: "text-emerald-500", href: "/reports" }]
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
        <Link prefetch={false} key={stat.name} href={stat.href} className="block group">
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
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Dashboard Overview</h1>
        <Link prefetch={false} 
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
      {onboardingEnabled && <OnboardingTasksWidget rows={onboardingRows} page={Math.min(taskPage, taskPages)} totalPages={taskPages} />}
    </div>
  );
}

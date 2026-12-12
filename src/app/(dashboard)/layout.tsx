import { Sidebar, type SidebarBranches, type SidebarGym } from "@/frontend/components/Sidebar";
import { redirect } from "next/navigation";
import { getCurrentGym } from "@/backend/gym";
import { requirePageCapability } from "@/backend/auth-guard";
import { can } from "@/shared/permissions";
import { prisma } from "@/backend/prisma";
import { istDateKey } from "@/shared/time";
import { getGymFeatureFlags } from "@/backend/feature-flags";
import { getEntitledFeatureMap, getGymSubscriptionLifecycle, shouldShowGraceBanner } from "@/backend/entitlements";
import { formatIst } from "@/shared/ist-date";
import BackButton from "@/frontend/components/BackButton";
import LiveRefresh from "@/frontend/components/LiveRefresh";
import { DemoSandboxRibbon } from "@/frontend/components/demo/DemoSandboxRibbon";
import { FEATURE_FLAGS, PLAN_LABELS, requiredPlanFor } from "@/shared/plan-catalog";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: LayoutProps<"/">) {
  const ctx = await requirePageCapability();
  // Trainers get their own streamlined portal, never the desk dashboard.
  if (ctx.role === "TRAINER") redirect("/trainer-portal");
  const gym = await getCurrentGym();
  const lifecycle = await getGymSubscriptionLifecycle(gym.id);
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") redirect("/subscription-paused");

  // Branch switcher for chain owners / platform admins (hidden for solo gyms).
  let branches: SidebarBranches | null = null;
  if (can(ctx, "branch.switch")) {
    const where = ctx.role === "SUPER_ADMIN" ? { isActive: true } : { isActive: true, organizationId: ctx.organizationId ?? "__none__" };
    const [options, org] = await Promise.all([
      prisma.gym.findMany({ where, orderBy: [{ branchCode: "asc" }, { name: "asc" }], take: 100, select: { id: true, name: true, branchCode: true, city: true } }),
      ctx.organizationId ? prisma.organization.findUnique({ where: { id: ctx.organizationId }, select: { name: true } }) : null,
    ]);
    branches = { organizationName: org?.name ?? null, activeGymId: ctx.activeGymId, options };
  }
  // Trial-day boundary: end of today in IST.
  const endOfTodayIst = new Date(`${istDateKey(new Date())}T23:59:59.999+05:30`);
  const [enabledFeatures, entitledFeatures, sidebarCounts] = await Promise.all([
    getGymFeatureFlags(gym.id),
    getEntitledFeatureMap(gym.id),
    prisma.$queryRaw<Array<{ deniedToday: number; leadsFollowUp: number }>>`
      SELECT
        (SELECT COUNT(*)::int FROM "Attendance" a
          WHERE a."gymId" = ${gym.id} AND a.date = ${istDateKey(new Date())} AND a."verifiedStatus" <> 'ALLOWED') AS "deniedToday",
        (SELECT COUNT(*)::int FROM "Lead" l
          WHERE l."gymId" = ${gym.id} AND (
            l.status IN ('NEW', 'TRIAL_ATTENDED') OR
            (l.status = 'TRIAL_SCHEDULED' AND l."trialDate" <= ${endOfTodayIst})
          )) AS "leadsFollowUp"
    `.catch(() => [{ deniedToday: 0, leadsFollowUp: 0 }]),
  ]);
  const deniedToday = sidebarCounts[0]?.deniedToday ?? 0;
  const leadsFollowUp = sidebarCounts[0]?.leadsFollowUp ?? 0;
  const sidebarGym: SidebarGym = {
    name: gym.name,
    location: [gym.city, gym.state].filter(Boolean).join(", ") || null,
    upiEnabled: gym.upiId.length > 0,
    gstRegistered: Boolean(gym.gstin),
    deniedToday,
    leadsFollowUp,
  };

  return (
    <div className="flex min-h-screen w-full flex-col bg-background lg:flex-row">
      <div className="print:hidden">
        <Sidebar gym={sidebarGym} user={{ name: ctx.name, role: ctx.role, capabilities: ctx.capabilities }} branches={branches} features={enabledFeatures} entitled={entitledFeatures} requiredPlans={Object.fromEntries(FEATURE_FLAGS.map((key) => [key, PLAN_LABELS[requiredPlanFor(key)]]))} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64 print:pl-0">
        {gym.isDemo && <DemoSandboxRibbon tier={gym.planTier} />}
        {lifecycle.status === "GRACE" && shouldShowGraceBanner(ctx.role) && lifecycle.expiry && <div role="status" className="mx-4 mt-4 rounded-xl border border-[#FFC300]/40 bg-[#FFC300]/10 px-4 py-3 text-sm text-[#FFC300] md:mx-6 lg:mx-8"><strong>Renewal needed.</strong> Your subscription expired {formatIst(lifecycle.expiry, "dd MMM yyyy")} (IST). {lifecycle.graceDaysRemaining} grace {lifecycle.graceDaysRemaining === 1 ? "day" : "days"} remaining.</div>}
        <main className="flex-1 animate-fade-in p-4 md:p-6 lg:p-8 print:p-0"><LiveRefresh /><BackButton />{children}</main>
      </div>
    </div>
  );
}

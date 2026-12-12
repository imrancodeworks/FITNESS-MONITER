import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { DEFAULT_PLAN_CATALOG, FEATURE_FLAGS, FEATURE_LABELS, PLAN_CATALOG, PLAN_LABELS, RATE_LIMIT_RULE_KEYS, RATE_LIMIT_RULES } from "@/shared/plan-catalog";
import { PLAN_TIERS } from "@/backend/plan-rules";
import { prisma } from "@/backend/prisma";
import { Panel } from "../components";
import { PlanRuleEditor } from "./plan-rule-editor";

export const dynamic = "force-dynamic";

export default async function PlatformPlansPage() {
  const admin = await requirePlatformAdminPage();
  const [saved, counts] = await Promise.all([
    prisma.platformPlanRule.findMany({ select: { planTier: true, updatedAt: true, updatedBy: true } }),
    prisma.gym.groupBy({ by: ["planTier"], where: { isDemo: false }, _count: { _all: true } }),
  ]);
  const savedBy = new Map(saved.map((row) => [row.planTier, row]));
  const countBy = new Map(counts.map((row) => [row.planTier, row._count._all]));
  const rateRules = RATE_LIMIT_RULE_KEYS.map((key) => ({ key, label: RATE_LIMIT_RULES[key].label, min: RATE_LIMIT_RULES[key].min, max: RATE_LIMIT_RULES[key].max }));
  return <Panel name={admin.name} email={admin.email}>
    <p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">COMMERCIAL RULES</p>
    <h1 className="mt-2 text-3xl font-bold">Plan rules</h1>
    <p className="mt-2 max-w-3xl text-white/60">Decide what each plan includes. Saved rules apply to every gym on that plan within 15 seconds: member and staff quotas, which modules unlock, upgrade prompts, and anti-abuse throttles. Gyms with a custom (negotiated) limit keep it.</p>
    <div className="mt-8 space-y-6">
      {PLAN_TIERS.map((tier) => {
        const live = PLAN_CATALOG[tier];
        const meta = savedBy.get(tier);
        return <PlanRuleEditor key={tier} tier={tier} label={PLAN_LABELS[tier]} gyms={countBy.get(tier) ?? 0}
          customised={Boolean(meta)} updatedBy={meta?.updatedBy ?? null} updatedAt={meta?.updatedAt.toISOString() ?? null}
          features={FEATURE_FLAGS.map((key) => ({ key, label: FEATURE_LABELS[key] }))} rateRules={rateRules}
          value={{ maxActiveMembers: live.maxActiveMembers, maxStaffUsers: live.maxStaffUsers, monthlyInr: live.monthlyInr, features: [...live.features], rateLimits: { ...live.rateLimits } }}
          defaults={{ maxActiveMembers: DEFAULT_PLAN_CATALOG[tier].maxActiveMembers, maxStaffUsers: DEFAULT_PLAN_CATALOG[tier].maxStaffUsers, monthlyInr: DEFAULT_PLAN_CATALOG[tier].monthlyInr }} />;
      })}
    </div>
  </Panel>;
}

import type { PlanTier } from "@prisma/client";

export const FEATURE_FLAGS = [
  "leads_board", "retention_radar", "public_rate_card", "referral_program", "instagram_roi",
  "cash_drawer_close", "phone_masking", "audit_log_viewer", "profit_loss_erp", "biometric_sync",
  "mobile_fingerprint_checkin", "diet_plans", "beginner_onboarding", "micro_pos",
  "multi_branch_hq", "trainer_payroll", "member_app_otp", "amenity_credits", "slot_booking",
] as const;
export type FeatureFlag = (typeof FEATURE_FLAGS)[number];
export const GROWTH_PRO_FEATURES = FEATURE_FLAGS.slice(0, 14) as readonly FeatureFlag[];
export const ENTERPRISE_FEATURES = FEATURE_FLAGS.slice(14) as readonly FeatureFlag[];
export const OPERATIONAL_OPT_IN_FEATURES = ["instagram_roi", "biometric_sync", "mobile_fingerprint_checkin", "micro_pos", "phone_masking"] as const satisfies readonly FeatureFlag[];

export const PLAN_CATALOG: Record<PlanTier, { monthlyInr: number; monthlyAed: number; maxBranches: number | null; maxActiveMembers: number | null; maxStaffUsers: number | null; features: readonly FeatureFlag[] }> = {
  STARTER: { monthlyInr: 299, monthlyAed: 129, maxBranches: 1, maxActiveMembers: 250, maxStaffUsers: 3, features: ["leads_board"] },
  GROWTH_PRO: { monthlyInr: 799, monthlyAed: 279, maxBranches: 1, maxActiveMembers: 600, maxStaffUsers: 10, features: GROWTH_PRO_FEATURES },
  ENTERPRISE: { monthlyInr: 1799, monthlyAed: 549, maxBranches: null, maxActiveMembers: null, maxStaffUsers: null, features: FEATURE_FLAGS },
};

export function isFeatureFlag(key: string): key is FeatureFlag {
  return (FEATURE_FLAGS as readonly string[]).includes(key);
}

export function defaultFeatureSettings(tier: PlanTier): Record<FeatureFlag, boolean> {
  const entitled = new Set<FeatureFlag>(PLAN_CATALOG[tier].features);
  const defaults = Object.fromEntries(FEATURE_FLAGS.map((key) => [key, entitled.has(key) && !(OPERATIONAL_OPT_IN_FEATURES as readonly string[]).includes(key)]));
  return defaults as Record<FeatureFlag, boolean>;
}

export function resolveEntitledFeatures(tier: PlanTier, overrides: unknown): Record<FeatureFlag, boolean> {
  const allowed = new Set<FeatureFlag>(PLAN_CATALOG[tier].features);
  const values = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides as Record<string, unknown> : {};
  for (const [key, value] of Object.entries(values)) if (isFeatureFlag(key) && typeof value === "boolean") value ? allowed.add(key) : allowed.delete(key);
  return Object.fromEntries(FEATURE_FLAGS.map((key) => [key, allowed.has(key)])) as Record<FeatureFlag, boolean>;
}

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

/**
 * Commercial limits (Dec 2026 pricing review). Included members are per gym/branch.
 * `memberCeiling` is the most a paid add-on pack can reach before the gym must move
 * to the next plan; Super-Admin can still set any per-gym limit (stored on Gym).
 * Per-member revenue falls with plan size (299/50, 799/150, 1799/500) so upgrades stay attractive.
 */
/** Per-plan throttles the Super-Admin can tune. Keys are stable; values are hits per window. */
export const RATE_LIMIT_RULES = {
  publicLeadsPer10Min: { label: "Public join-form submissions per visitor (10 min)", windowMs: 10 * 60_000, min: 1, max: 1000 },
  kioskScansPerMinute: { label: "QR kiosk check-ins per network (1 min)", windowMs: 60_000, min: 5, max: 5000 },
  fingerprintCheckinsPerMinute: { label: "Phone fingerprint check-ins per network (1 min)", windowMs: 60_000, min: 5, max: 5000 },
} as const;
export type RateLimitRule = keyof typeof RATE_LIMIT_RULES;
export const RATE_LIMIT_RULE_KEYS = Object.keys(RATE_LIMIT_RULES) as RateLimitRule[];
export type PlanRateLimits = Record<RateLimitRule, number>;

export interface PlanDefinition { monthlyInr: number; monthlyAed: number; maxBranches: number | null; maxActiveMembers: number; memberCeiling: number; extraMemberPackSize: number; extraMemberPackInr: number; maxStaffUsers: number; features: readonly FeatureFlag[]; rateLimits: PlanRateLimits }
/** Shipped defaults. Never mutated: Super-Admin edits are layered onto PLAN_CATALOG. */
export const DEFAULT_PLAN_CATALOG: Readonly<Record<PlanTier, Readonly<PlanDefinition>>> = Object.freeze({
  STARTER: Object.freeze({ monthlyInr: 299, monthlyAed: 129, maxBranches: 1, maxActiveMembers: 50, memberCeiling: 100, extraMemberPackSize: 50, extraMemberPackInr: 149, maxStaffUsers: 3, features: ["leads_board"] as readonly FeatureFlag[], rateLimits: { publicLeadsPer10Min: 10, kioskScansPerMinute: 30, fingerprintCheckinsPerMinute: 30 } }),
  GROWTH_PRO: Object.freeze({ monthlyInr: 799, monthlyAed: 279, maxBranches: 1, maxActiveMembers: 150, memberCeiling: 200, extraMemberPackSize: 50, extraMemberPackInr: 199, maxStaffUsers: 10, features: GROWTH_PRO_FEATURES, rateLimits: { publicLeadsPer10Min: 10, kioskScansPerMinute: 60, fingerprintCheckinsPerMinute: 60 } }),
  ENTERPRISE: Object.freeze({ monthlyInr: 1799, monthlyAed: 549, maxBranches: null, maxActiveMembers: 500, memberCeiling: 1000, extraMemberPackSize: 100, extraMemberPackInr: 249, maxStaffUsers: 25, features: FEATURE_FLAGS, rateLimits: { publicLeadsPer10Min: 20, kioskScansPerMinute: 120, fingerprintCheckinsPerMinute: 120 } }),
});
function cloneDefinition(def: Readonly<PlanDefinition>): PlanDefinition { return { ...def, features: [...def.features], rateLimits: { ...def.rateLimits } }; }
/**
 * Live catalog. On the server, `ensurePlanRules()` (src/backend/plan-rules.ts) overlays the
 * Super-Admin's saved rules onto these objects in place, so every caller sees them.
 */
export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  STARTER: cloneDefinition(DEFAULT_PLAN_CATALOG.STARTER),
  GROWTH_PRO: cloneDefinition(DEFAULT_PLAN_CATALOG.GROWTH_PRO),
  ENTERPRISE: cloneDefinition(DEFAULT_PLAN_CATALOG.ENTERPRISE),
};
export interface PlanRuleOverride { maxActiveMembers: number; maxStaffUsers: number; monthlyInr?: number; features: readonly FeatureFlag[]; rateLimits: Partial<PlanRateLimits> }
/** Replaces the live definition of `tier` with defaults + `override` (null = back to defaults). */
export function applyPlanRule(tier: PlanTier, override: PlanRuleOverride | null): void {
  const next = cloneDefinition(DEFAULT_PLAN_CATALOG[tier]);
  if (override) {
    next.maxActiveMembers = override.maxActiveMembers;
    next.maxStaffUsers = override.maxStaffUsers;
    if (typeof override.monthlyInr === "number") next.monthlyInr = override.monthlyInr;
    next.features = FEATURE_FLAGS.filter((key) => override.features.includes(key));
    next.memberCeiling = Math.max(next.memberCeiling, next.maxActiveMembers);
    for (const key of RATE_LIMIT_RULE_KEYS) { const value = override.rateLimits[key]; if (typeof value === "number" && Number.isFinite(value)) next.rateLimits[key] = value; }
  }
  Object.assign(PLAN_CATALOG[tier], next);
}

/** Human-readable module names (Settings, Plan rules, gym overrides). */
export const FEATURE_LABELS: Record<FeatureFlag, string> = {
  leads_board: "Leads CRM", retention_radar: "Retention Radar", public_rate_card: "Public Rate Card", referral_program: "Referral Program", instagram_roi: "Instagram ROI",
  cash_drawer_close: "Cash Drawer Close", phone_masking: "Staff Phone Masking", audit_log_viewer: "Audit Log Viewer", profit_loss_erp: "Profit & Loss ERP", biometric_sync: "Biometric Device Sync",
  mobile_fingerprint_checkin: "Mobile Fingerprint Check-In", diet_plans: "Member Diet Plans", beginner_onboarding: "30-Day Onboarding", micro_pos: "Micro-POS", multi_branch_hq: "Multi-Branch HQ",
  trainer_payroll: "Trainer Payroll", member_app_otp: "Member App OTP", amenity_credits: "Amenity Credits", slot_booking: "Slot Booking",
};

export const PLAN_LABELS: Record<PlanTier, string> = { STARTER: "Starter", GROWTH_PRO: "Growth Pro", ENTERPRISE: "Enterprise" };
/** Cheapest plan that includes a module (for "Upgrade to ..." prompts). */
export function requiredPlanFor(feature: FeatureFlag): PlanTier {
  return (["STARTER", "GROWTH_PRO", "ENTERPRISE"] as const).find((tier) => PLAN_CATALOG[tier].features.includes(feature)) ?? "ENTERPRISE";
}

/** Gym-stored limit wins (Super-Admin editable); a missing value falls back to the plan default — never "unlimited". */
export function effectiveMemberLimit(tier: PlanTier, stored: number | null | undefined): number { return stored ?? PLAN_CATALOG[tier].maxActiveMembers; }
export function effectiveStaffLimit(tier: PlanTier, stored: number | null | undefined): number { return stored ?? PLAN_CATALOG[tier].maxStaffUsers; }
/**
 * Branch cap for a gym chain. A platform-set value wins; otherwise the strictest plan among its
 * branches applies (Enterprise = unlimited, so a chain is unlimited only when every branch is Enterprise).
 * null = unlimited.
 */
export function effectiveBranchLimit(stored: number | null | undefined, tiers: readonly PlanTier[]): number | null {
  if (stored != null) return stored;
  const caps = tiers.map((tier) => PLAN_CATALOG[tier].maxBranches).filter((cap): cap is number => cap !== null);
  return caps.length ? Math.min(...caps) : null;
}

export function isFeatureFlag(key: string): key is FeatureFlag {
  return (FEATURE_FLAGS as readonly string[]).includes(key);
}

export function defaultFeatureSettings(tier: PlanTier): Record<FeatureFlag, boolean> {
  const entitled = new Set<FeatureFlag>(PLAN_CATALOG[tier].features);
  const defaults = Object.fromEntries(FEATURE_FLAGS.map((key) => [key, entitled.has(key) && !(OPERATIONAL_OPT_IN_FEATURES as readonly string[]).includes(key)]));
  return defaults as Record<FeatureFlag, boolean>;
}

/** Demo sandbox only: every module the tier includes is switched ON so a pitch shows the full product. */
export function demoFeatureSettings(tier: PlanTier): Record<FeatureFlag, boolean> {
  const entitled = new Set<FeatureFlag>(PLAN_CATALOG[tier].features);
  return Object.fromEntries(FEATURE_FLAGS.map((key) => [key, entitled.has(key)])) as Record<FeatureFlag, boolean>;
}

export function resolveEntitledFeatures(tier: PlanTier, overrides: unknown): Record<FeatureFlag, boolean> {
  const allowed = new Set<FeatureFlag>(PLAN_CATALOG[tier].features);
  const values = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides as Record<string, unknown> : {};
  for (const [key, value] of Object.entries(values)) if (isFeatureFlag(key) && typeof value === "boolean") value ? allowed.add(key) : allowed.delete(key);
  return Object.fromEntries(FEATURE_FLAGS.map((key) => [key, allowed.has(key)])) as Record<FeatureFlag, boolean>;
}

import { cache } from "react";
import type { PlanTier, Prisma, PrismaClient, SubscriptionStatus } from "@prisma/client";
import { istAddDays } from "@/shared/ist-date";
import { prisma } from "@/backend/prisma";
import { FEATURE_FLAGS, effectiveMemberLimit, effectiveStaffLimit, resolveEntitledFeatures, type FeatureFlag } from "@/shared/plan-catalog";
import type { RoleValue } from "@/shared/permissions";
import { ensurePlanRules } from "@/backend/plan-rules";

type Db = PrismaClient | Prisma.TransactionClient;
type Snapshot = { planTier: PlanTier; subscriptionStatus: SubscriptionStatus; subscriptionStartsAt: Date; subscriptionEndsAt: Date | null; graceEndsAt: Date | null; maxActiveMembers: number | null; maxStaffUsers: number | null; featureOverridesJson: Prisma.JsonValue; settings: Record<string, string> };
export type SubscriptionState = SubscriptionStatus | "NOT_FOUND";
export function shouldShowGraceBanner(role: RoleValue): boolean { return role === "CHAIN_OWNER" || role === "BRANCH_MANAGER"; }

function computeSubscriptionStatus(row: Pick<Snapshot, "subscriptionStatus" | "subscriptionStartsAt" | "subscriptionEndsAt" | "graceEndsAt">, now = new Date()): SubscriptionState {
  if (row.subscriptionStatus === "SUSPENDED") return "SUSPENDED";
  if (row.subscriptionStartsAt > now) return "SUSPENDED";
  if (row.subscriptionStatus === "GRACE") {
    const graceEnd = row.graceEndsAt ?? (row.subscriptionEndsAt ? istAddDays(row.subscriptionEndsAt, 5) : null);
    return graceEnd && now > graceEnd ? "SUSPENDED" : "GRACE";
  }
  if (row.subscriptionEndsAt && now > row.subscriptionEndsAt) {
    const graceEnd = row.graceEndsAt ?? istAddDays(row.subscriptionEndsAt, 5);
    return now > graceEnd ? "SUSPENDED" : "GRACE";
  }
  return row.subscriptionStatus;
}

async function loadSnapshot(gymId: string, db: Db): Promise<Snapshot | null> {
  await ensurePlanRules(false, db);
  const [gym, settings] = await Promise.all([
    db.gym.findUnique({ where: { id: gymId }, select: { planTier: true, subscriptionStatus: true, subscriptionStartsAt: true, subscriptionEndsAt: true, graceEndsAt: true, maxActiveMembers: true, maxStaffUsers: true, featureOverridesJson: true } }),
    db.setting.findMany({ where: { gymId }, select: { key: true, value: true } }),
  ]);
  if (!gym) return null;
  return { ...gym, settings: Object.fromEntries(settings.map((item) => [item.key, item.value])) };
}
const cachedSnapshot = cache((gymId: string) => loadSnapshot(gymId, prisma));
export function resolveEffectiveEntitlements(gymId: string): Promise<Snapshot | null> { return cachedSnapshot(gymId); }

export async function getGymSubscriptionState(gymId: string, now?: Date): Promise<SubscriptionState> {
  const row = await resolveEffectiveEntitlements(gymId);
  return row ? computeSubscriptionStatus(row, now) : "NOT_FOUND";
}

export async function getGymSubscriptionLifecycle(gymId: string, now = new Date()): Promise<{ status: SubscriptionState; expiry: Date | null; graceDaysRemaining: number }> {
  const row = await resolveEffectiveEntitlements(gymId);
  if (!row) return { status: "NOT_FOUND", expiry: null, graceDaysRemaining: 0 };
  const status = computeSubscriptionStatus(row, now);
  if (status !== "GRACE") return { status, expiry: row.subscriptionEndsAt, graceDaysRemaining: 0 };
  const graceEndDate = row.graceEndsAt ?? (row.subscriptionEndsAt ? istAddDays(row.subscriptionEndsAt, 5) : null);
  if (!graceEndDate) return { status, expiry: row.subscriptionEndsAt, graceDaysRemaining: 0 };
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const graceKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(graceEndDate);
  const today = new Date(`${todayKey}T00:00:00Z`).getTime();
  const graceEnd = new Date(`${graceKey}T00:00:00Z`).getTime();
  const graceDaysRemaining = Math.max(0, Math.ceil((graceEnd - today) / (24 * 60 * 60 * 1000)));
  return { status, expiry: row.subscriptionEndsAt, graceDaysRemaining };
}

export async function isFeatureEntitled(gymId: string, featureKey: FeatureFlag, db?: Db): Promise<boolean> {
  const row = db ? await loadSnapshot(gymId, db) : await resolveEffectiveEntitlements(gymId);
  if (!row || computeSubscriptionStatus(row) === "SUSPENDED") return false;
  return resolveEntitledFeatures(row.planTier, row.featureOverridesJson)[featureKey];
}

function operationalValue(key: FeatureFlag, settings: Record<string, string>): string | undefined {
  // Phone masking is switched in Settings under mask_member_phones_for_staff; that key is the gym's choice.
  // (Provisioning also writes a phone_masking row, which must never shadow it.)
  if (key === "phone_masking") return settings.mask_member_phones_for_staff ?? settings.phone_masking;
  return settings[key];
}
function operationalEnabled(key: FeatureFlag, value: string | undefined): boolean {
  const optIn = ["mobile_fingerprint_checkin", "instagram_roi", "diet_plans", "beginner_onboarding", "micro_pos", "amenity_credits", "slot_booking", "biometric_sync", "phone_masking"].includes(key);
  return optIn ? value === "true" || value === "1" : value !== "false" && value !== "0" && value !== "disabled";
}
export async function isFeatureEffectivelyEnabled(gymId: string, featureKey: FeatureFlag, db?: Db): Promise<boolean> {
  const row = db ? await loadSnapshot(gymId, db) : await resolveEffectiveEntitlements(gymId);
  if (!row || computeSubscriptionStatus(row) === "SUSPENDED") return false;
  return resolveEntitledFeatures(row.planTier, row.featureOverridesJson)[featureKey] && operationalEnabled(featureKey, operationalValue(featureKey, row.settings));
}

export class QuotaExceededError extends Error {
  constructor(public readonly quota: "active members" | "staff users", public readonly limit: number) { super(`Plan limit reached: this gym allows ${limit} ${quota}. Ask your administrator for an extra member pack or upgrade the plan to add more.`); this.name = "QuotaExceededError"; }
}
async function assertQuota(gymId: string, additionalCount: number, db: Prisma.TransactionClient, kind: "members" | "staff"): Promise<void> {
  if (!Number.isInteger(additionalCount) || additionalCount < 1) throw new Error("additionalCount must be a positive integer.");
  await lockQuotaResource(gymId, db, kind);
  await ensurePlanRules(false, db);
  const gym = await db.gym.findUnique({ where: { id: gymId }, select: { planTier: true, maxActiveMembers: true, maxStaffUsers: true } });
  if (!gym) throw new Error("Gym not found.");
  const limit = kind === "members" ? effectiveMemberLimit(gym.planTier, gym.maxActiveMembers) : effectiveStaffLimit(gym.planTier, gym.maxStaffUsers);
  const current = kind === "members"
    ? await db.member.count({ where: { gymId, isArchived: false } })
    : await db.user.count({ where: { gymId, isActive: true, role: { in: ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] } } });
  if (current + additionalCount > limit) throw new QuotaExceededError(kind === "members" ? "active members" : "staff users", limit);
}
async function lockQuotaResource(gymId: string, tx: Prisma.TransactionClient, kind: "members" | "staff"): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${kind}:${gymId}`}, 0)) IS NULL AS locked`;
}
export async function lockTenantQuotaChanges(gymId: string, tx: Prisma.TransactionClient): Promise<void> {
  await lockQuotaResource(gymId, tx, "members");
  await lockQuotaResource(gymId, tx, "staff");
}
export function assertActiveMemberQuota(gymId: string, additionalCount: number, tx: Prisma.TransactionClient): Promise<void> { return assertQuota(gymId, additionalCount, tx, "members"); }
export function assertStaffQuota(gymId: string, additionalCount: number, tx: Prisma.TransactionClient): Promise<void> { return assertQuota(gymId, additionalCount, tx, "staff"); }

export function subscriptionStatusAt(row: Pick<Snapshot, "subscriptionStatus" | "subscriptionStartsAt" | "subscriptionEndsAt" | "graceEndsAt">, now: Date): SubscriptionState { return computeSubscriptionStatus(row, now); }
export const ALL_FEATURE_KEYS = FEATURE_FLAGS;

/** Layer-1 entitlement per module (what the paid plan + Super-Admin overrides allow), independent of Layer-2 toggles. */
export async function getEntitledFeatureMap(gymId: string): Promise<Record<FeatureFlag, boolean>> {
  const row = await resolveEffectiveEntitlements(gymId);
  const suspended = !row || computeSubscriptionStatus(row) === "SUSPENDED";
  const resolved = row ? resolveEntitledFeatures(row.planTier, row.featureOverridesJson) : null;
  return Object.fromEntries(FEATURE_FLAGS.map((key) => [key, !suspended && Boolean(resolved?.[key])])) as Record<FeatureFlag, boolean>;
}

/** Current member usage vs the gym's effective limit, for meters and upgrade prompts. */
export async function getMemberUsage(gymId: string): Promise<{ used: number; limit: number; planTier: PlanTier } | null> {
  await ensurePlanRules();
  const [gym, used] = await Promise.all([
    prisma.gym.findUnique({ where: { id: gymId }, select: { planTier: true, maxActiveMembers: true } }),
    prisma.member.count({ where: { gymId, isArchived: false } }),
  ]);
  return gym ? { used, limit: effectiveMemberLimit(gym.planTier, gym.maxActiveMembers), planTier: gym.planTier } : null;
}

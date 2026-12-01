import { cache } from "react";
import type { PlanTier, Prisma, PrismaClient, SubscriptionStatus } from "@prisma/client";
import { istAddDays } from "@/lib/ist-date";
import { prisma } from "@/lib/prisma";
import { FEATURE_FLAGS, resolveEntitledFeatures, type FeatureFlag } from "@/lib/plan-catalog";

type Db = PrismaClient | Prisma.TransactionClient;
type Snapshot = { planTier: PlanTier; subscriptionStatus: SubscriptionStatus; subscriptionStartsAt: Date; subscriptionEndsAt: Date | null; graceEndsAt: Date | null; maxActiveMembers: number | null; maxStaffUsers: number | null; featureOverridesJson: Prisma.JsonValue; settings: Record<string, string> };
export type SubscriptionState = SubscriptionStatus | "NOT_FOUND";

function computeSubscriptionStatus(row: Pick<Snapshot, "subscriptionStatus" | "subscriptionStartsAt" | "subscriptionEndsAt" | "graceEndsAt">, now = new Date()): SubscriptionState {
  if (row.subscriptionStatus === "SUSPENDED") return "SUSPENDED";
  if (row.subscriptionStartsAt > now) return "SUSPENDED";
  if (row.subscriptionStatus === "GRACE") return row.graceEndsAt && now > row.graceEndsAt ? "SUSPENDED" : "GRACE";
  if (row.subscriptionEndsAt && now > row.subscriptionEndsAt) {
    const graceEnd = row.graceEndsAt ?? istAddDays(row.subscriptionEndsAt, 5);
    return now > graceEnd ? "SUSPENDED" : "GRACE";
  }
  return row.subscriptionStatus;
}

async function loadSnapshot(gymId: string, db: Db): Promise<Snapshot | null> {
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

export async function isFeatureEntitled(gymId: string, featureKey: FeatureFlag, db?: Db): Promise<boolean> {
  const row = db ? await loadSnapshot(gymId, db) : await resolveEffectiveEntitlements(gymId);
  if (!row || computeSubscriptionStatus(row) === "SUSPENDED") return false;
  return resolveEntitledFeatures(row.planTier, row.featureOverridesJson)[featureKey];
}

function operationalValue(key: FeatureFlag, settings: Record<string, string>): string | undefined {
  return settings[key] ?? (key === "phone_masking" ? settings.mask_member_phones_for_staff : undefined);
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
  constructor(public readonly quota: "active members" | "staff users", public readonly limit: number) { super(`Plan limit reached: this gym allows ${limit} ${quota}. Upgrade the plan to add more.`); this.name = "QuotaExceededError"; }
}
async function assertQuota(gymId: string, additionalCount: number, db: Prisma.TransactionClient, kind: "members" | "staff"): Promise<void> {
  if (!Number.isInteger(additionalCount) || additionalCount < 1) throw new Error("additionalCount must be a positive integer.");
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${kind}:${gymId}`}, 0))`;
  const gym = await db.gym.findUnique({ where: { id: gymId }, select: kind === "members" ? { maxActiveMembers: true } : { maxStaffUsers: true } });
  if (!gym) throw new Error("Gym not found.");
  const limit = kind === "members" ? (gym as { maxActiveMembers: number | null }).maxActiveMembers : (gym as { maxStaffUsers: number | null }).maxStaffUsers;
  if (limit === null) return;
  const current = kind === "members"
    ? await db.member.count({ where: { gymId, isArchived: false } })
    : await db.user.count({ where: { gymId, isActive: true, role: { in: ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] } } });
  if (current + additionalCount > limit) throw new QuotaExceededError(kind === "members" ? "active members" : "staff users", limit);
}
export function assertActiveMemberQuota(gymId: string, additionalCount: number, tx: Prisma.TransactionClient): Promise<void> { return assertQuota(gymId, additionalCount, tx, "members"); }
export function assertStaffQuota(gymId: string, additionalCount: number, tx: Prisma.TransactionClient): Promise<void> { return assertQuota(gymId, additionalCount, tx, "staff"); }

export function subscriptionStatusAt(row: Pick<Snapshot, "subscriptionStatus" | "subscriptionStartsAt" | "subscriptionEndsAt" | "graceEndsAt">, now: Date): SubscriptionState { return computeSubscriptionStatus(row, now); }
export const ALL_FEATURE_KEYS = FEATURE_FLAGS;

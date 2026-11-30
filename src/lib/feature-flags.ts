import { notFound } from "next/navigation";
import { cache } from "react";
import { getGymSetting, getGymSettings, type SettingKey } from "@/lib/gym-settings";
import type { Prisma, PrismaClient } from "@prisma/client";

export const FEATURE_FLAGS = [
  "multi_branch_hq",
  "member_app_otp",
  "trainer_payroll",
  "biometric_sync",
  "leads_board",
  "retention_radar",
  "cash_drawer_close",
  "mobile_fingerprint_checkin",
  "public_rate_card",
  "referral_program",
  "instagram_roi",
  "diet_plans",
  "beginner_onboarding",
  "micro_pos",
  "amenity_credits",
  "slot_booking",
  "profit_loss_erp",
] as const;

export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

export function isFeatureFlag(key: string): key is FeatureFlag {
  return (FEATURE_FLAGS as readonly string[]).includes(key as FeatureFlag);
}

function featureValueEnabled(flag: FeatureFlag, value: string | null | undefined): boolean {
  if (["mobile_fingerprint_checkin", "instagram_roi", "diet_plans", "beginner_onboarding", "micro_pos", "amenity_credits", "slot_booking"].includes(flag)) {
    return value === "true" || value === "1";
  }
  return value !== "false" && value !== "0" && value !== "disabled";
}

/**
 * Checks if a feature flag is enabled for a given gym.
 * Default is true unless explicitly set to "false", "0", or "disabled",
 * except the opt-in modules which default to false.
 */
export async function isFeatureEnabled(gymId: string, flag: FeatureFlag, db?: PrismaClient | Prisma.TransactionClient): Promise<boolean> {
  const value = await getGymSetting(gymId, flag as any, db);
  return featureValueEnabled(flag, value);
}

/**
 * Server guard for page.tsx boundaries. Triggers Next.js notFound() (HTTP 404) if disabled.
 */
export async function requireFeatureForPage(gymId: string, flag: FeatureFlag): Promise<void> {
  const enabled = await isFeatureEnabled(gymId, flag);
  if (!enabled) {
    notFound();
  }
}

/**
 * Server guard for Route Handlers / API boundaries. Returns 403 Response if disabled, null if enabled.
 */
export async function guardFeatureForApi(gymId: string, flag: FeatureFlag): Promise<Response | null> {
  const enabled = await isFeatureEnabled(gymId, flag);
  if (!enabled) {
    return new Response(JSON.stringify({ error: `Feature ${flag} is disabled for this gym` }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }
  return null;
}

/**
 * Server guard for Server Actions. Throws an error if disabled.
 */
export async function assertFeatureForAction(gymId: string, flag: FeatureFlag): Promise<void> {
  const enabled = await isFeatureEnabled(gymId, flag);
  if (!enabled) {
    throw new Error(`Feature ${flag} is disabled for this gym.`);
  }
}

/**
 * Loads all feature flags for a gym in parallel.
 */
const readRequestGymFeatureFlags = cache(async (gymId: string): Promise<Record<FeatureFlag, boolean>> => {
  const settings = await getGymSettings(gymId);
  return Object.fromEntries(FEATURE_FLAGS.map((flag) => [flag, featureValueEnabled(flag, settings[flag as SettingKey])])) as Record<FeatureFlag, boolean>;
});

export function getGymFeatureFlags(gymId: string): Promise<Record<FeatureFlag, boolean>> {
  return readRequestGymFeatureFlags(gymId);
}

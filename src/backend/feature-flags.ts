import { redirect } from "next/navigation";
import { cache } from "react";
import type { Prisma, PrismaClient } from "@prisma/client";
import { isFeatureEffectivelyEnabled } from "@/backend/entitlements";
import { FEATURE_FLAGS, isFeatureFlag, type FeatureFlag } from "@/shared/plan-catalog";

export { FEATURE_FLAGS, isFeatureFlag };
export type { FeatureFlag };

export async function isFeatureEnabled(gymId: string, flag: FeatureFlag, db?: PrismaClient | Prisma.TransactionClient): Promise<boolean> {
  return isFeatureEffectivelyEnabled(gymId, flag, db);
}

export async function requireFeatureForPage(gymId: string, flag: FeatureFlag): Promise<void> {
  if (!(await isFeatureEnabled(gymId, flag))) redirect(`/locked?feature=${flag}`);
}

export async function guardFeatureForApi(gymId: string, flag: FeatureFlag, db?: PrismaClient | Prisma.TransactionClient): Promise<Response | null> {
  if (await isFeatureEnabled(gymId, flag, db)) return null;
  return new Response(JSON.stringify({ error: `Feature ${flag} is disabled for this gym` }), { status: 403, headers: { "Content-Type": "application/json" } });
}

export async function assertFeatureForAction(gymId: string, flag: FeatureFlag, db?: PrismaClient | Prisma.TransactionClient): Promise<void> {
  if (!(await isFeatureEnabled(gymId, flag, db))) throw new Error(`Feature ${flag} is disabled for this gym.`);
}

const readRequestGymFeatureFlags = cache(async (gymId: string): Promise<Record<FeatureFlag, boolean>> => {
  const flags = await Promise.all(FEATURE_FLAGS.map((flag) => isFeatureEffectivelyEnabled(gymId, flag)));
  return Object.fromEntries(FEATURE_FLAGS.map((flag, index) => [flag, flags[index]])) as Record<FeatureFlag, boolean>;
});

export function getGymFeatureFlags(gymId: string): Promise<Record<FeatureFlag, boolean>> { return readRequestGymFeatureFlags(gymId); }

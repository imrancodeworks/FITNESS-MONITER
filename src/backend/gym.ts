import { cache } from "react";
import type { Gym } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { AuthorizationError, getStaffContext } from "@/backend/auth-guard";

/** Id of the primary gym provisioned by the migration and seeds. */
export const DEFAULT_GYM_ID = "default-gym";

/**
 * Resolves the gym (tenant) for the signed-in staff user. Never falls back to
 * another tenant: a user whose gym row is missing gets an AuthorizationError.
 * Memoised per request via React `cache`.
 */
export const getCurrentGym = cache(async (): Promise<Gym> => {
  // Branch-aware: chain owners get the branch they switched to, everyone
  // else is pinned to their own branch (see auth-guard.ts).
  const ctx = await getStaffContext();
  if (!ctx) throw new AuthorizationError("Unauthorized");
  const gym = await prisma.gym.findUnique({ where: { id: ctx.activeGymId } });
  if (!gym) throw new AuthorizationError("Your branch no longer exists. Contact the administrator.");
  return gym;
});

/** Tenant id of the signed-in staff user — use it to scope every query. */
export async function getCurrentGymId(): Promise<string> {
  return (await getCurrentGym()).id;
}


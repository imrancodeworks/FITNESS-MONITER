"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "@/backend/prisma";
import { ACTIVE_GYM_COOKIE, AuthorizationError, requireBranchAccess, requireCapability, type StaffContext } from "@/backend/auth-guard";
import { audit } from "@/backend/audit";
import { assertFeatureForAction } from "@/backend/feature-flags";

export interface SwitchBranchResult {
  ok: boolean;
  error?: string;
}

/**
 * Switches the active branch for chain owners / platform admins. The cookie
 * only stores a preference: getStaffContext() re-validates it against the
 * user's organization on every request, so a forged cookie is ignored.
 */
export async function switchBranch(gymId: string): Promise<SwitchBranchResult> {
  let ctx: StaffContext;
  try {
    ctx = await requireCapability("branch.switch");
    await requireBranchAccess(gymId);
    await assertFeatureForAction(ctx.activeGymId, "multi_branch_hq");
  } catch (err) {
    if (err instanceof AuthorizationError) return { ok: false, error: err.message };
    throw err;
  }
  const gym = await prisma.gym.findUnique({ where: { id: gymId }, select: { isActive: true } });
  if (!gym?.isActive) return { ok: false, error: "That branch is inactive." };

  // Tenant-context change for a chain owner / platform admin: always audited.
  await audit({
    gymId,
    action: "BRANCH_SWITCHED",
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "Gym",
    entityId: gymId,
    before: { activeGymId: ctx.activeGymId },
    after: { activeGymId: gymId },
  });
  (await cookies()).set(ACTIVE_GYM_COOKIE, gymId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

import type { Prisma, Role } from "@prisma/client";
import { assertStaffQuota } from "@/backend/entitlements";

export function countsTowardStaffQuota(role: Role | string): boolean {
  return role === "BRANCH_MANAGER" || role === "FRONT_DESK" || role === "TRAINER";
}

/** Shared transaction guard used by staff creation, promotion, and reactivation. */
export async function assertStaffChangeWithinQuota(
  tx: Prisma.TransactionClient,
  input: { gymId: string; role: Role | string; wasActive?: boolean; willBeActive?: boolean; previousRole?: Role | string },
): Promise<void> {
  const previousCounts = countsTowardStaffQuota(input.previousRole ?? input.role) && (input.wasActive ?? false);
  const nextCounts = countsTowardStaffQuota(input.role) && (input.willBeActive ?? true);
  if (nextCounts && !previousCounts) await assertStaffQuota(input.gymId, 1, tx);
}

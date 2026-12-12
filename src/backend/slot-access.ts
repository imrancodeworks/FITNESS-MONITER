import type { AccessOptions } from "@/shared/access";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { prisma } from "@/backend/prisma";

export async function slotAccessOptions(gymId: string): Promise<AccessOptions> {
  if (!(await isFeatureEnabled(gymId, "slot_booking"))) return {};
  const ladiesOnlyWindows = await prisma.gymSlot.findMany({
    where: { gymId, isActive: true, ladiesOnly: true },
    select: { startMinuteIst: true, endMinuteIst: true },
  });
  return { slotBookingEnabled: true, ladiesOnlyWindows };
}

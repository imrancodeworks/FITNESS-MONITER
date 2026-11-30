import type { AccessOptions } from "@/lib/access";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

export async function slotAccessOptions(gymId: string): Promise<AccessOptions> {
  if (!(await isFeatureEnabled(gymId, "slot_booking"))) return {};
  const ladiesOnlyWindows = await prisma.gymSlot.findMany({
    where: { gymId, isActive: true, ladiesOnly: true },
    select: { startMinuteIst: true, endMinuteIst: true },
  });
  return { slotBookingEnabled: true, ladiesOnlyWindows };
}

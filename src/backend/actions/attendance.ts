"use server";

import { prisma } from "@/backend/prisma";
import { revalidatePath } from "next/cache";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { accessMemberInclude, syncMemberAccessSafely } from "@/backend/devices";
import { recordGatePunch } from "@/backend/punch";

export type CheckInResult = { ok: true } | { ok: false; error: string };

/**
 * Front-desk check-in through the shared gate rule. A refusal is a normal outcome, returned (not
 * thrown) so the desk sees the real reason: production builds hide thrown server-action messages.
 */
export async function checkIn(memberId: string): Promise<CheckInResult> {
  await requireCapability("desk.operate");
  const gym = await getCurrentGym();

  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId: gym.id },
    include: accessMemberInclude,
  });
  if (!member) {
    return { ok: false, error: "Member not found." };
  }

  const now = new Date();

  // Prevent duplicate active check-ins
  const existingActive = await prisma.attendance.findFirst({
    where: {
      gymId: gym.id,
      memberId,
      checkOut: null,
      verifiedStatus: "ALLOWED",
    },
    select: { id: true },
  });

  if (existingActive) {
    return { ok: false, error: "Member is already checked in." };
  }

  const result = await recordGatePunch({
    gymId: gym.id,
    member,
    at: now,
    direction: "IN",
    checkInType: "MANUAL",
    deviceSerial: null,
    externalId: null,
    now,
  });

  if (result.outcome === "DENIED") {
    await syncMemberAccessSafely(member.id);
    revalidatePath("/attendance");
    revalidatePath("/kiosk");
    revalidatePath(`/members/${memberId}`);
    return { ok: false, error: `Entry denied: ${result.decision?.reason ?? result.verifiedStatus ?? "Access denied"}` };
  }

  revalidatePath("/members");
  revalidatePath(`/members/${memberId}`);
  revalidatePath("/attendance");
  revalidatePath("/kiosk");
  return { ok: true };
}

export async function checkOut(attendanceId: string) {
  await requireCapability("desk.operate");
  const gym = await getCurrentGym();

  const now = new Date();

  const attendance = await prisma.attendance.findFirst({
    where: { id: attendanceId, gymId: gym.id }
  });

  if (!attendance) {
    throw new Error("Attendance record not found.");
  }

  if (attendance.checkOut) {
    throw new Error("Already checked out.");
  }

  if (now.getTime() < attendance.checkIn.getTime()) {
    throw new Error("Checkout time cannot be before check-in time.");
  }

  await prisma.attendance.update({
    where: { id: attendanceId },
    data: { checkOut: now }
  });

  revalidatePath("/members");
  revalidatePath(`/members/${attendance.memberId}`);
}

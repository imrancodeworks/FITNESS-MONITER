"use server";
import { istDateKey } from "@/lib/ist-date";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireCapability } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";

export async function checkIn(memberId: string) {
  await requireCapability("desk.operate");
  const gym = await getCurrentGym();

  const member = await prisma.member.findFirst({ where: { id: memberId, gymId: gym.id }, select: { id: true } });
  if (!member) {
    throw new Error("Member not found.");
  }

  const now = new Date();
  const dateStr = istDateKey(now);

  // Prevent duplicate active check-ins
  const existingActive = await prisma.attendance.findFirst({
    where: {
      memberId,
      checkOut: null,
      verifiedStatus: "ALLOWED",
    }
  });

  if (existingActive) {
    throw new Error("Member is already checked in.");
  }

  await prisma.attendance.create({
    data: {
      gymId: gym.id,
      memberId,
      checkIn: now,
      date: dateStr,
    }
  });

  revalidatePath("/members");
  revalidatePath(`/members/${memberId}`);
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

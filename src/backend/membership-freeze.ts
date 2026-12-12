import type { Prisma } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { istStartOfDay, istEndOfDay, istDayDiff, istAddDays, parseIstDay } from "@/shared/ist-date";
import { writeAudit } from "@/backend/audit";
import { can, type RoleValue, type CapabilitySubject } from "@/shared/permissions";
import { z } from "zod";

export const freezeInputSchema = z.strictObject({
  membershipId: z.string().uuid("Invalid membership ID"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Start date must be YYYY-MM-DD"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "End date must be YYYY-MM-DD"),
  reason: z.string().max(250, "Reason cannot exceed 250 characters").optional().nullable(),
  idempotencyKey: z.string().min(8, "Invalid idempotency key"),
});

export type FreezeInput = z.infer<typeof freezeInputSchema>;

export interface FreezeResult {
  success: boolean;
  freezeId: string;
  originalEndDate: Date;
  newEndDate: Date;
  freezeDays: number;
  duplicate: boolean;
}

/**
 * Freezes/pauses an active membership for an IST date window.
 * Extends membership.endDate by exact frozen days inside a transaction,
 * and appends a MEMBERSHIP_FROZEN audit record.
 */
export async function freezeMembership(
  gymId: string,
  userId: string,
  role: CapabilitySubject,
  input: FreezeInput
): Promise<FreezeResult> {
  if (!can(role, "finance.view")) {
    throw new Error("Only Managers and Owners are authorized to freeze memberships.");
  }

  const validated = freezeInputSchema.parse(input);
  const now = new Date();
  const today = istStartOfDay(now);

  // Real IST calendar days only: "2026-02-30" is refused instead of becoming NaN days.
  const startDay = parseIstDay(validated.startDate);
  const endDay = parseIstDay(validated.endDate);
  if (!startDay || !endDay) throw new Error("Pick real calendar dates for the freeze.");
  const start = istStartOfDay(startDay);
  const end = istEndOfDay(endDay);

  if (start < today) {
    throw new Error("Retroactive freezes are not permitted. Start date must be today or a future date.");
  }

  if (end < start) {
    throw new Error("Freeze end date cannot precede start date.");
  }

  // Exact calendar days
  const freezeDays = istDayDiff(start, end) + 1;
  if (freezeDays < 1) {
    throw new Error("Freeze period must be at least 1 day.");
  }

  return await prisma.$transaction(async (tx) => {
    // Lock the same membership row that is being extended so two overlapping
    // freezes cannot both calculate from the same stale endDate.
    const lockedMembership = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Membership"
      WHERE "id" = ${validated.membershipId} AND "gymId" = ${gymId}
      FOR UPDATE`;
    if (lockedMembership.length === 0) {
      throw new Error("Membership not found for this gym.");
    }

    // 1. Idempotency check
    const existing = await tx.membershipFreeze.findUnique({
      where: {
        gymId_idempotencyKey: {
          gymId,
          idempotencyKey: validated.idempotencyKey,
        },
      },
      include: { membership: true },
    });

    if (existing) {
      return {
        success: true,
        freezeId: existing.id,
        originalEndDate: existing.membership.endDate,
        newEndDate: existing.membership.endDate,
        freezeDays: existing.days,
        duplicate: true,
      };
    }

    // 2. Fetch target membership and verify tenant isolation
    const membership = await tx.membership.findFirst({
      where: { id: validated.membershipId, gymId },
      include: { member: { select: { fullName: true } } },
    });

    if (!membership) {
      throw new Error("Membership not found for this gym.");
    }

    if (membership.endDate < today) {
      throw new Error("Cannot freeze an expired membership.");
    }
    if (start < istStartOfDay(membership.startDate)) {
      throw new Error("The freeze cannot start before the membership does.");
    }
    // A pause must begin while the plan is still running; otherwise it would only add free days.
    if (start > membership.endDate) {
      throw new Error("The freeze must start on or before the membership's last day.");
    }
    if (freezeDays > 365) {
      throw new Error("A single freeze can be at most 365 days.");
    }

    // 3. Reject overlapping active freezes
    const overlapping = await tx.membershipFreeze.findFirst({
      where: {
        gymId,
        membershipId: membership.id,
        status: "ACTIVE",
        OR: [
          { startDate: { lte: end }, endDate: { gte: start } },
        ],
      },
    });

    if (overlapping) {
      throw new Error("This membership already has an active freeze covering these dates.");
    }

    // 4. Calculate extended end date
    const originalEndDate = membership.endDate;
    const newEndDate = istAddDays(originalEndDate, freezeDays);

    // 5. Create freeze record
    const freeze = await tx.membershipFreeze.create({
      data: {
        gymId,
        membershipId: membership.id,
        startDate: start,
        endDate: end,
        days: freezeDays,
        reason: validated.reason?.trim() || null,
        createdById: userId,
        idempotencyKey: validated.idempotencyKey,
        status: "ACTIVE",
      },
    });

    // 6. Update membership with extended end date
    await tx.membership.update({
      where: { id: membership.id },
      data: { endDate: newEndDate },
    });

    await shiftLaterMemberships(tx, membership, originalEndDate, newEndDate);

    // 7. Audit log entry
    await writeAudit(tx, {
      gymId,
      action: "MEMBERSHIP_FROZEN",
      actor: { userId, role: typeof role === "string" ? role : role.role },
      memberId: membership.memberId,
      entity: "MembershipFreeze",
      entityId: freeze.id,
      before: {
        membershipId: membership.id,
        endDate: originalEndDate.toISOString(),
      },
      after: {
        membershipId: membership.id,
        freezeId: freeze.id,
        startDate: validated.startDate,
        endDate: validated.endDate,
        freezeDays,
        extendedEndDate: newEndDate.toISOString(),
        reason: validated.reason?.trim() || null,
        memberName: membership.member.fullName,
      },
    });

    return {
      success: true,
      freezeId: freeze.id,
      originalEndDate,
      newEndDate,
      freezeDays,
      duplicate: false,
    };
  });
}

/**
 * A renewal already booked behind the paused plan moves with it, so the member never loses days to
 * an overlap. Pausing pushes back every later plan that would now overlap; resuming early pulls
 * forward the ones that were booked back to back.
 */
async function shiftLaterMemberships(
  tx: Prisma.TransactionClient,
  paused: { id: string; gymId: string; memberId: string; startDate: Date },
  oldEnd: Date,
  newEnd: Date,
): Promise<void> {
  const later = await tx.membership.findMany({
    where: { gymId: paused.gymId, memberId: paused.memberId, id: { not: paused.id }, startDate: { gt: paused.startDate } },
    orderBy: { startDate: "asc" },
    select: { id: true, startDate: true, endDate: true, freezes: { where: { status: "ACTIVE" }, select: { id: true, startDate: true, endDate: true } } },
  });
  let previousOldEnd = oldEnd;
  let previousNewEnd = newEnd;
  for (const next of later) {
    const gap = istDayDiff(previousOldEnd, next.startDate);
    const pushForward = newEnd > oldEnd && next.startDate <= previousNewEnd;
    const pullBack = newEnd < oldEnd && gap === 1;
    if (!pushForward && !pullBack) break;
    const days = istDayDiff(next.startDate, istAddDays(previousNewEnd, 1));
    const endDate = istAddDays(next.endDate, days);
    await tx.membership.update({ where: { id: next.id }, data: { startDate: istAddDays(next.startDate, days), endDate } });
    for (const f of next.freezes) {
      await tx.membershipFreeze.update({ where: { id: f.id }, data: { startDate: istAddDays(f.startDate, days), endDate: istAddDays(f.endDate, days) } });
    }
    previousOldEnd = next.endDate;
    previousNewEnd = endDate;
  }
}

export interface UnfreezeResult {
  success: boolean;
  freezeId: string;
  revertedEndDate: Date;
  unusedDays: number;
}

/**
 * Early unfreeze for paused memberships. Recalculates unused freeze days,
 * adjusts membership.endDate back transactionally, and records to AuditLog.
 */
export async function unfreezeMembership(
  gymId: string,
  freezeId: string,
  userId: string,
  role: CapabilitySubject
): Promise<UnfreezeResult> {
  if (!can(role, "finance.view")) {
    throw new Error("Only Managers and Owners are authorized to unfreeze memberships.");
  }

  if (typeof freezeId !== "string" || !/^[0-9a-f-]{36}$/i.test(freezeId)) throw new Error("Active freeze record not found.");
  return await prisma.$transaction(async (tx) => {
    // Lock the freeze, then its membership: a double-clicked "Unfreeze" waits here and then
    // finds the freeze already completed, so unused days are never subtracted twice.
    const lockedFreeze = await tx.$queryRaw<{ membershipId: string }[]>`
      SELECT "membershipId" FROM "MembershipFreeze" WHERE "id" = ${freezeId} AND "gymId" = ${gymId} FOR UPDATE`;
    if (lockedFreeze.length === 0) throw new Error("Active freeze record not found.");
    await tx.$queryRaw`SELECT "id" FROM "Membership" WHERE "id" = ${lockedFreeze[0]!.membershipId} AND "gymId" = ${gymId} FOR UPDATE`;
    const freeze = await tx.membershipFreeze.findFirst({
      where: { id: freezeId, gymId, status: "ACTIVE" },
      include: {
        membership: {
          include: { member: { select: { fullName: true } } },
        },
      },
    });

    if (!freeze) {
      throw new Error("Active freeze record not found.");
    }

    const now = new Date();
    const today = istStartOfDay(now);

    let unusedDays = 0;
    if (today <= freeze.startDate) {
      // Freeze hasn't started yet: all days are unused
      unusedDays = freeze.days;
    } else if (today <= freeze.endDate) {
      // Freeze is ongoing: unfreezing today means days from today to endDate are unused
      const usedDays = istDayDiff(freeze.startDate, today);
      unusedDays = Math.max(0, freeze.days - usedDays);
    } else {
      // Freeze already passed
      unusedDays = 0;
    }

    const originalEndDate = freeze.membership.endDate;
    const revertedEndDate = istAddDays(originalEndDate, -unusedDays);

    // Update freeze status
    await tx.membershipFreeze.update({
      where: { id: freeze.id },
      data: {
        status: "COMPLETED",
        unfrozenAt: now,
      },
    });

    // Update membership end date
    await tx.membership.update({
      where: { id: freeze.membershipId },
      data: { endDate: revertedEndDate },
    });

    if (unusedDays > 0) await shiftLaterMemberships(tx, freeze.membership, originalEndDate, revertedEndDate);

    // Write audit log
    await writeAudit(tx, {
      gymId,
      action: "MEMBERSHIP_UNFROZEN",
      actor: { userId, role: typeof role === "string" ? role : role.role },
      memberId: freeze.membership.memberId,
      entity: "MembershipFreeze",
      entityId: freeze.id,
      before: {
        membershipId: freeze.membershipId,
        endDate: originalEndDate.toISOString(),
      },
      after: {
        membershipId: freeze.membershipId,
        freezeId: freeze.id,
        unfrozenAt: now.toISOString(),
        unusedDaysDeducted: unusedDays,
        revertedEndDate: revertedEndDate.toISOString(),
        memberName: freeze.membership.member.fullName,
      },
    });

    return {
      success: true,
      freezeId: freeze.id,
      revertedEndDate,
      unusedDays,
    };
  });
}

/**
 * Checks if a member has an active freeze covering today in IST.
 */
export async function isMemberFrozenToday(gymId: string, memberId: string): Promise<{ isFrozen: boolean; freezeReason?: string | null; resumeDate?: Date }> {
  const now = new Date();
  const today = istStartOfDay(now);

  const activeFreeze = await prisma.membershipFreeze.findFirst({
    where: {
      gymId,
      membership: { memberId },
      status: "ACTIVE",
      startDate: { lte: today },
      endDate: { gte: today },
    },
    select: {
      reason: true,
      endDate: true,
    },
  });

  if (!activeFreeze) {
    return { isFrozen: false };
  }

  return {
    isFrozen: true,
    freezeReason: activeFreeze.reason,
    resumeDate: istAddDays(activeFreeze.endDate, 1),
  };
}

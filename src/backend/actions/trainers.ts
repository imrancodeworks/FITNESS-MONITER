"use server";
import { rejoinDates } from "@/shared/payroll";
import { log } from "@/backend/logger";
import { istDateKey, istPlanEnd, istMidnight, parseIstDay } from "@/shared/ist-date";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/backend/prisma";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGymId } from "@/backend/gym";
import { normalizeIndianPhone } from "@/shared/phone";
import { ptCommission, sessionCommission } from "@/shared/crm";
import { assertFeatureForAction } from "@/backend/feature-flags";
import { audit, writeAudit } from "@/backend/audit";
import { getGymSetting } from "@/backend/gym-settings";

export interface TrainerFormState {
  ok?: boolean;
  error?: string;
  message?: string;
}

export interface PtActionResult {
  ok: boolean;
  error?: string;
  completed?: boolean;
  sessionNumber?: number;
}

/** A mistaken punch can be undone for this long. */
const UNDO_WINDOW_MS = 15 * 60 * 1000;

function text(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function revalidateTrainers() {
  revalidatePath("/trainers");
  revalidatePath("/reports/trainers");
}

class PtError extends Error {}

// ─── Trainers ───────────────────────────────────────────────

const trainerSchema = z.strictObject({
  name: z.string().min(2, "Enter the trainer's name").max(80),
  email: z.union([z.literal(""), z.email("Enter a valid email")]),
  specialization: z.string().max(80),
  baseMonthlySalary: z.coerce.number().min(0, "Salary cannot be negative").max(10_000_000),
  ptCommissionPercent: z.coerce.number().min(0, "Commission must be 0–100%").max(100, "Commission must be 0–100%"),
});

export async function createTrainer(_prev: TrainerFormState, fd: FormData): Promise<TrainerFormState> {
  const ctx = await requireCapability("pt.manage");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "trainer_payroll");
  const parsed = trainerSchema.safeParse({
    name: text(fd, "name"),
    email: text(fd, "email"),
    specialization: text(fd, "specialization"),
    baseMonthlySalary: text(fd, "baseMonthlySalary") || "0",
    ptCommissionPercent: text(fd, "ptCommissionPercent") || (await getGymSetting(gymId, "defaultPtCommissionPercent")) || "20",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid trainer details" };
  const phone = normalizeIndianPhone(text(fd, "phone"));
  if (!phone) return { error: "Enter a valid 10-digit Indian mobile number." };
  const joinedText = text(fd, "joinedOn");
  const joinedOn = joinedText ? parseIstDay(joinedText) : new Date();
  if (!joinedOn) return { error: "Pick a real joining date." };

  const trainer = await prisma.trainer.create({
    data: {
      gymId,
      name: parsed.data.name,
      phone: phone.e164,
      email: parsed.data.email || null,
      specialization: parsed.data.specialization || null,
      baseMonthlySalary: parsed.data.baseMonthlySalary,
      ptCommissionPercent: parsed.data.ptCommissionPercent,
      joinedOn,
    },
    select: { id: true },
  });
  await audit({
    gymId,
    action: "TRAINER_CREATED",
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "Trainer",
    entityId: trainer.id,
    after: { name: parsed.data.name, baseMonthlySalary: parsed.data.baseMonthlySalary, ptCommissionPercent: parsed.data.ptCommissionPercent },
  });
  revalidateTrainers();
  return { ok: true, message: `${parsed.data.name} added.` };
}

export async function toggleTrainerActive(trainerId: string): Promise<void> {
  const ctx = await requireCapability("pt.manage");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "trainer_payroll");
  const t = await prisma.trainer.findFirst({ where: { id: trainerId, gymId }, select: { isActive: true, leftOn: true } });
  if (!t) return;
  await prisma.trainer.update({ where: { id: trainerId }, data: { isActive: !t.isActive, ...(t.isActive ? { leftOn: new Date() } : rejoinDates(t.leftOn)) } });
  await audit({
    gymId,
    action: t.isActive ? "TRAINER_DEACTIVATED" : "TRAINER_REACTIVATED",
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "Trainer",
    entityId: trainerId,
    before: { isActive: t.isActive },
    after: { isActive: !t.isActive },
  });
  revalidateTrainers();
}

// ─── PT packages ────────────────────────────────────────────

const packageSchema = z.strictObject({
  memberId: z.string().min(1, "Select a member"),
  trainerId: z.string().min(1, "Select a trainer"),
  totalSessions: z.coerce.number().int().min(1, "At least 1 session").max(200, "At most 200 sessions"),
  packageFee: z.coerce.number().min(0, "Fee cannot be negative").max(10_000_000),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a start date"),
  validityDays: z.coerce.number().int().min(7, "Validity must be 7–365 days").max(365, "Validity must be 7–365 days"),
});

export async function assignPtPackage(_prev: TrainerFormState, fd: FormData): Promise<TrainerFormState> {
  const ctx = await requireCapability("pt.sell");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "trainer_payroll");
  const parsed = packageSchema.safeParse({
    memberId: text(fd, "memberId"),
    trainerId: text(fd, "trainerId"),
    totalSessions: text(fd, "totalSessions"),
    packageFee: text(fd, "packageFee"),
    startDate: text(fd, "startDate"),
    validityDays: text(fd, "validityDays"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid package" };
  const d = parsed.data;

  const [member, trainer] = await Promise.all([
    prisma.member.findFirst({ where: { id: d.memberId, gymId, isArchived: false }, select: { id: true, fullName: true } }),
    prisma.trainer.findFirst({ where: { id: d.trainerId, gymId, isActive: true }, select: { id: true, name: true, ptCommissionPercent: true } }),
  ]);
  if (!member) return { error: "Member not found." };
  if (!trainer) return { error: "Trainer not found or inactive." };

  const startDate = istMidnight(d.startDate);
  const created = await prisma.personalTrainingSession.create({
    data: {
      gymId,
      trainerId: trainer.id,
      memberId: member.id,
      totalSessions: d.totalSessions,
      startDate,
      endDate: istPlanEnd(startDate, { days: d.validityDays }),
      packageFee: d.packageFee,
      // Snapshot so later changes to the trainer's % never rewrite past deals.
      trainerCommissionAmount: ptCommission(d.packageFee, trainer.ptCommissionPercent),
    },
    select: { id: true },
  });
  await audit({
    gymId,
    action: "PT_PACKAGE_SOLD",
    actor: { userId: ctx.userId, role: ctx.role },
    memberId: member.id,
    entity: "PersonalTrainingSession",
    entityId: created.id,
    after: { trainerId: trainer.id, totalSessions: d.totalSessions, packageFee: d.packageFee, startDate, validityDays: d.validityDays },
  });
  revalidateTrainers();
  revalidatePath(`/members/${member.id}`);
  if (fd.get("collectNow") === "on" && d.packageFee > 0) {
    // Straight to the payment desk: UPI QR / cash / split + GST receipt.
    redirect(`/payments/new?ptPackageId=${created.id}`);
  }
  return { ok: true, message: `${d.totalSessions}-session package assigned to ${member.fullName} with ${trainer.name}.` };
}

/**
 * One-tap "session done". Uses optimistic concurrency on completedSessions
 * plus a unique (package, sessionNumber) log key, so a double tap or two
 * desks tapping at once can never credit the same session twice.
 */
export async function logPtSession(packageId: string, notes?: string): Promise<PtActionResult> {
  const ctx = await requireCapability("pt.punch");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "trainer_payroll");
  try {
    const result = await prisma.$transaction(async (tx) => {
      const pkg = await tx.personalTrainingSession.findFirst({ where: { id: packageId, gymId } });
      if (!pkg) throw new PtError("Package not found.");
      if (ctx.role === "TRAINER" && pkg.trainerId !== ctx.trainerId) {
        throw new PtError("You can only log sessions for your own clients.");
      }
      if (pkg.status !== "ACTIVE") throw new PtError(`This package is ${pkg.status.toLowerCase()}.`);
      if (pkg.completedSessions >= pkg.totalSessions) throw new PtError("All sessions are already used.");
      const today = istDateKey(new Date());
      if (today < istDateKey(pkg.startDate)) throw new PtError("This package has not started yet.");
      if (today > istDateKey(pkg.endDate)) throw new PtError("This package's validity has ended. Sell a new package to continue.");

      const n = pkg.completedSessions + 1;
      const done = n === pkg.totalSessions;
      const claimed = await tx.personalTrainingSession.updateMany({
        where: { id: pkg.id, status: "ACTIVE", completedSessions: pkg.completedSessions },
        data: { completedSessions: n, ...(done ? { status: "COMPLETED" } : {}) },
      });
      if (claimed.count !== 1) throw new PtError("This package was just updated — refresh and try again.");

      await tx.pTSessionLog.create({
        data: {
          gymId,
          sessionId: pkg.id,
          trainerId: pkg.trainerId,
          memberId: pkg.memberId,
          sessionNumber: n,
          commissionAmount: sessionCommission(pkg.trainerCommissionAmount, pkg.totalSessions, n),
          notes: notes?.trim().slice(0, 300) || null,
        },
      });
      // Commission is credited per delivered session: audit who logged it.
      await writeAudit(tx, {
        gymId,
        action: "PT_SESSION_LOGGED",
        actor: { userId: ctx.userId, role: ctx.role },
        memberId: pkg.memberId,
        entity: "PersonalTrainingSession",
        entityId: pkg.id,
        after: { sessionNumber: n, totalSessions: pkg.totalSessions, completed: done },
      });
      return { ok: true, completed: done, sessionNumber: n };
    });
    revalidateTrainers();
    return result;
  } catch (err) {
    if (err instanceof PtError) return { ok: false, error: err.message };
    log.error("actions.trainers", "logPtSession failed", err);
    return { ok: false, error: "Could not log the session. Please try again." };
  }
}

/** Reverts the most recent session punch if it was made within the undo window. */
export async function undoLastPtSession(packageId: string): Promise<PtActionResult> {
  const ctx = await requireCapability("pt.punch");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "trainer_payroll");
  try {
    const result = await prisma.$transaction(async (tx) => {
      const pkg = await tx.personalTrainingSession.findFirst({ where: { id: packageId, gymId } });
      if (!pkg || pkg.status === "CANCELLED") throw new PtError("Package not found.");
      if (ctx.role === "TRAINER" && pkg.trainerId !== ctx.trainerId) {
        throw new PtError("You can only log sessions for your own clients.");
      }
      const last = await tx.pTSessionLog.findFirst({ where: { sessionId: pkg.id }, orderBy: { sessionNumber: "desc" } });
      if (!last || last.sessionNumber !== pkg.completedSessions) throw new PtError("Nothing to undo.");
      if (Date.now() - last.sessionDate.getTime() > UNDO_WINDOW_MS) {
        throw new PtError("Sessions can only be undone within 15 minutes.");
      }
      const reverted = await tx.personalTrainingSession.updateMany({
        where: { id: pkg.id, completedSessions: pkg.completedSessions },
        data: { completedSessions: pkg.completedSessions - 1, status: "ACTIVE" },
      });
      if (reverted.count !== 1) throw new PtError("This package was just updated — refresh and try again.");
      await tx.pTSessionLog.delete({ where: { id: last.id } });
      // The deleted log carried commission: keep a permanent record of the undo.
      await writeAudit(tx, {
        gymId,
        action: "PT_SESSION_UNDONE",
        actor: { userId: ctx.userId, role: ctx.role },
        memberId: pkg.memberId,
        entity: "PTSessionLog",
        entityId: last.id,
        before: last,
      });
      return { ok: true, sessionNumber: pkg.completedSessions - 1 };
    });
    revalidateTrainers();
    return result;
  } catch (err) {
    if (err instanceof PtError) return { ok: false, error: err.message };
    log.error("actions.trainers", "undoLastPtSession failed", err);
    return { ok: false, error: "Could not undo. Please try again." };
  }
}

export async function cancelPtPackage(packageId: string): Promise<void> {
  const ctx = await requireCapability("pt.manage");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "trainer_payroll");
  // Commission already credited for delivered sessions stays; nothing further accrues.
  await prisma.$transaction(async (tx) => {
    const res = await tx.personalTrainingSession.updateMany({
      where: { id: packageId, gymId, status: "ACTIVE" },
      data: { status: "CANCELLED" },
    });
    if (res.count) {
      await writeAudit(tx, {
        gymId,
        action: "PT_PACKAGE_CANCELLED",
        actor: { userId: ctx.userId, role: ctx.role },
        entity: "PersonalTrainingSession",
        entityId: packageId,
        before: { status: "ACTIVE" },
        after: { status: "CANCELLED" },
      });
    }
  });
  revalidateTrainers();
}

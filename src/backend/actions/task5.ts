"use server";
import { publicErrorMessage } from "@/backend/safe-error";
import type { DietPreference, FitnessGoal } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff, requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { assertFeatureForAction } from "@/backend/feature-flags";
import { prisma } from "@/backend/prisma";
import { writeAudit } from "@/backend/audit";
import { getGymSetting } from "@/backend/gym-settings";
import { assignMemberSlotTx, bodyMetricsSchema, isOneHourSlot, recordPosSaleTx, redeemAmenityCreditTx, saveDietPlan } from "@/backend/task5";
import { validateMealSlots } from "@/backend/diet-engine";
import { can } from "@/shared/permissions";

function errMsg(err: unknown, fallback = "Action failed."): string {
  if (err instanceof z.ZodError) return err.issues[0]?.message ?? "Invalid input.";
  return publicErrorMessage(err, fallback);
}

export async function saveDietPlanAction(memberId: string, data: unknown) {
  try {
    const ctx = await requireStaff();
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "diet_plans");
    if (!can(ctx, "desk.operate")) {
      const assigned = ctx.role === "TRAINER" && ctx.trainerId
        ? await prisma.personalTrainingSession.findFirst({ where: { gymId: gym.id, memberId, trainerId: ctx.trainerId, status: "ACTIVE" }, select: { id: true } })
        : null;
      if (!assigned) return { ok: false as const, error: "You do not have permission for this member." };
    }
    const member = await prisma.member.findFirst({ where: { id: memberId, gymId: gym.id }, select: { id: true } });
    if (!member) return { ok: false as const, error: "Member not found." };
    const schema = z.strictObject({
      dailyCalories: z.number().int().min(500).max(10000),
      proteinGrams: z.number().int().min(0).max(1000),
      carbsGrams: z.number().int().min(0).max(2000),
      fatGrams: z.number().int().min(0).max(1000),
      meals: z.unknown(),
      notes: z.string().max(1000).optional(),
    });
    const parsed = schema.safeParse(data);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid diet plan data." };
    if (!validateMealSlots(parsed.data.meals)) return { ok: false as const, error: "Meal slots are invalid." };
    const plan = await saveDietPlan({ gymId: gym.id, memberId, userId: ctx.userId, role: ctx.role, ...parsed.data, meals: parsed.data.meals });
    revalidatePath(`/members/${memberId}`);
    return { ok: true as const, id: plan.id };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not save diet plan.") };
  }
}

export async function updateMemberMetrics(memberId: string, input: { heightCm: number | null; weightKg: number | null; fitnessGoal: string; dietPreference: string }) {
  try {
    await requireCapability("desk.operate");
    const gym = await getCurrentGym();
    const parsed = bodyMetricsSchema.extend({
      fitnessGoal: z.enum(["", "FAT_LOSS", "MUSCLE_GAIN", "MAINTENANCE", "STRENGTH", "GENERAL_FITNESS"]),
      dietPreference: z.enum(["", "VEG", "NON_VEG", "EGGETARIAN", "VEGAN"]),
    }).safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid body metrics." };
    const result = await prisma.member.updateMany({
      where: { id: memberId, gymId: gym.id },
      data: {
        ...parsed.data,
        fitnessGoal: (parsed.data.fitnessGoal || null) as FitnessGoal | null,
        dietPreference: (parsed.data.dietPreference || null) as DietPreference | null,
      },
    });
    if (!result.count) return { ok: false as const, error: "Member not found." };
    revalidatePath(`/members/${memberId}`);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not update member metrics.") };
  }
}

export async function completeOnboardingMilestone(milestoneId: string, notes: string) {
  try {
    const ctx = await requireStaff();
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "beginner_onboarding");
    if (!(ctx.role === "TRAINER" || can(ctx, "finance.view") || ctx.role === "FRONT_DESK")) {
      return { ok: false as const, error: "You do not have permission to complete onboarding milestones." };
    }
    if (ctx.role === "TRAINER") {
      if (!ctx.trainerId) return { ok: false as const, error: "Trainer profile not linked." };
      const linked = await prisma.personalTrainingSession.findFirst({
        where: { gymId: gym.id, trainerId: ctx.trainerId, member: { onboardingMilestones: { some: { id: milestoneId } } } },
        select: { id: true },
      });
      if (!linked) return { ok: false as const, error: "This member is not assigned to you." };
    }
    const result = await prisma.$transaction(async (tx) => {
      const milestone = await tx.onboardingMilestone.findFirst({
        where: { id: milestoneId, gymId: gym.id },
        select: { id: true, memberId: true, status: true },
      });
      if (!milestone) return null;
      if (milestone.status === "COMPLETED") {
        return { memberId: milestone.memberId, alreadyCompleted: true };
      }
      const updated = await tx.onboardingMilestone.update({
        where: { id: milestone.id },
        data: { status: "COMPLETED", completedAt: new Date(), completedById: ctx.userId, notes: notes.trim().slice(0, 300) || null },
      });
      await writeAudit(tx, {
        gymId: gym.id,
        memberId: milestone.memberId,
        action: "ONBOARDING_MILESTONE_COMPLETED",
        actor: { userId: ctx.userId, role: ctx.role },
        entity: "OnboardingMilestone",
        entityId: milestone.id,
        after: { notes: updated.notes },
      });
      return { memberId: milestone.memberId, alreadyCompleted: false };
    });
    if (!result) return { ok: false as const, error: "Milestone not found." };
    revalidatePath(`/members/${result.memberId}`);
    revalidatePath("/");
    revalidatePath("/trainer-portal");
    return { ok: true as const, alreadyCompleted: result.alreadyCompleted };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not complete milestone.") };
  }
}

export async function recordPosSale(input: { itemId: string; quantity: number; paymentMode: "CASH" | "UPI"; idempotencyKey: string }) {
  try {
    const ctx = await requireCapability("desk.operate");
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "micro_pos");
    const parsed = z.strictObject({
      itemId: z.string().uuid("Invalid item ID."),
      quantity: z.number().int().min(1).max(100),
      paymentMode: z.enum(["CASH", "UPI"]),
      idempotencyKey: z.string().min(8).max(100),
    }).safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid sale request." };
    const data = parsed.data;
    if (!(await posPaymentModeAllowed(gym.id, data.paymentMode))) return { ok: false as const, error: "That payment method is switched off in Settings." };
    try {
      const sale = await prisma.$transaction((tx) => recordPosSaleTx(tx, { gymId: gym.id, ...data, soldById: ctx.userId, role: ctx.role }));
      return { ok: true as const, ...sale };
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        const prior = await prisma.posSale.findUnique({ where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: data.idempotencyKey } } });
        if (prior) return { ok: true as const, ...prior };
      }
      return { ok: false as const, error: errMsg(error, "Sale failed.") };
    }
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Sale failed.") };
  }
}

export async function voidPosSale(saleId: string, note: string) {
  try {
    const ctx = await requireStaff();
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "micro_pos");
    if (!can(ctx, "finance.view")) return { ok: false as const, error: "Only managers can void POS sales." };
    const voided = await prisma.$transaction(async (tx) => {
      const sale = await tx.posSale.findFirst({ where: { id: saleId, gymId: gym.id, isReversed: false } });
      if (!sale) return false;
      await tx.posSale.update({ where: { id: sale.id }, data: { isReversed: true, reversedAt: new Date(), reversedById: ctx.userId, notes: note.trim().slice(0, 300) || null } });
      await writeAudit(tx, { gymId: gym.id, actor: { userId: ctx.userId, role: ctx.role }, action: "POS_SALE_VOIDED", entity: "PosSale", entityId: sale.id, before: { isReversed: false }, after: { isReversed: true, note: note.slice(0, 300) } });
      return true;
    });
    if (!voided) return { ok: false as const, error: "Sale not found or already voided." };
    revalidatePath("/pos");
    revalidatePath("/cash-close");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not void sale.") };
  }
}

async function posPaymentModeAllowed(gymId: string, mode: "CASH" | "UPI"): Promise<boolean> {
  return (await getGymSetting(gymId, mode === "CASH" ? "paymentMethodCash" : "paymentMethodUPI")) !== "false";
}

/** Records a whole counter cart as one payment: every line is saved, or none. */
export async function recordPosCart(input: { cartKey: string; paymentMode: "CASH" | "UPI"; reference: string; lines: Array<{ itemId: string; quantity: number }> }) {
  try {
    const ctx = await requireCapability("desk.operate");
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "micro_pos");
    const parsed = z.strictObject({
      cartKey: z.string().uuid("Invalid sale request."),
      paymentMode: z.enum(["CASH", "UPI"]),
      reference: z.string().trim().max(60),
      lines: z.array(z.strictObject({ itemId: z.string().uuid("Invalid item ID."), quantity: z.number().int().min(1).max(100) })).min(1, "The cart is empty.").max(30),
    }).safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid sale request." };
    const d = parsed.data;
    if (new Set(d.lines.map((l) => l.itemId)).size !== d.lines.length) return { ok: false as const, error: "Each item can appear only once in the cart." };
    if (!(await posPaymentModeAllowed(gym.id, d.paymentMode))) return { ok: false as const, error: "That payment method is switched off in Settings." };
    const sales = await prisma.$transaction(async (tx) => {
      const out = [];
      for (const line of d.lines) {
        out.push(await recordPosSaleTx(tx, { gymId: gym.id, ...line, paymentMode: d.paymentMode, idempotencyKey: `${d.cartKey}:${line.itemId}`, soldById: ctx.userId, role: ctx.role, notes: d.paymentMode === "UPI" && d.reference ? `UPI ref: ${d.reference}` : undefined }));
      }
      return out;
    });
    revalidatePath("/pos");
    revalidatePath("/cash-close");
    return { ok: true as const, total: sales.reduce((sum, s) => sum + s.totalAmount, 0) };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Sale failed.") };
  }
}

/** Manager: change an item's price or take it off the counter. Past sales keep their price. */
export async function updatePosItem(input: { itemId: string; unitPrice: number; isActive: boolean }) {
  try {
    const ctx = await requireCapability("settings.manage");
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "micro_pos");
    const parsed = z.strictObject({ itemId: z.string().uuid("Invalid item ID."), unitPrice: z.number().min(0).max(100000), isActive: z.boolean() }).safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid item details." };
    const d = parsed.data;
    const found = await prisma.$transaction(async (tx) => {
      const before = await tx.posItem.findFirst({ where: { id: d.itemId, gymId: gym.id }, select: { unitPrice: true, isActive: true } });
      if (!before) return false;
      await tx.posItem.update({ where: { id: d.itemId }, data: { unitPrice: d.unitPrice, isActive: d.isActive } });
      await writeAudit(tx, { gymId: gym.id, action: "POS_ITEM_UPDATED", actor: { userId: ctx.userId, role: ctx.role }, entity: "PosItem", entityId: d.itemId, before, after: { unitPrice: d.unitPrice, isActive: d.isActive } });
      return true;
    });
    if (!found) return { ok: false as const, error: "Item not found." };
    revalidatePath("/pos");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not update item.") };
  }
}

export async function createPosItem(input: { name: string; category: string; unitPrice: number }) {
  try {
    await requireCapability("settings.manage");
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "micro_pos");
    const parsed = z.strictObject({
      name: z.string().trim().min(1).max(80),
      category: z.enum(["WATER", "SPROUTS", "SHAKE", "SUPPLEMENT", "OTHER"]),
      unitPrice: z.number().min(0).max(100000),
    }).safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid item details." };
    await prisma.posItem.create({ data: { gymId: gym.id, ...parsed.data } });
    revalidatePath("/pos");
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not add item.") };
  }
}

export async function grantAmenityCredits(input: { memberId: string; amenityType: string; credits: number; expiresAt: string; notes?: string }) {
  try {
    const ctx = await requireCapability("settings.manage");
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "amenity_credits");
    const parsed = z.strictObject({
      memberId: z.string().uuid("Invalid member ID."),
      amenityType: z.enum(["STEAM", "SAUNA", "ICE_BATH", "INBODY"]),
      credits: z.number().int().min(1).max(100),
      expiresAt: z.string().datetime(),
      notes: z.string().max(300).optional(),
    }).safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid amenity credit details." };
    const d = parsed.data;
    if (new Date(d.expiresAt) <= new Date()) return { ok: false as const, error: "Pick an expiry date in the future." };
    const balance = await prisma.$transaction(async (tx) => {
      const member = await tx.member.findFirst({ where: { id: d.memberId, gymId: gym.id }, select: { id: true } });
      if (!member) return null;
      // Credits that already expired stay expired: a new grant must not bring them back to life.
      await tx.amenityCreditBalance.updateMany({ where: { gymId: gym.id, memberId: d.memberId, amenityType: d.amenityType, expiresAt: { lte: new Date() } }, data: { remainingCredits: 0 } });
      const b = await tx.amenityCreditBalance.upsert({
        where: { gymId_memberId_amenityType: { gymId: gym.id, memberId: d.memberId, amenityType: d.amenityType } },
        create: { gymId: gym.id, memberId: d.memberId, amenityType: d.amenityType, remainingCredits: d.credits, expiresAt: new Date(d.expiresAt) },
        update: { remainingCredits: { increment: d.credits }, expiresAt: new Date(d.expiresAt) },
      });
      await tx.amenityUsageLog.create({ data: { gymId: gym.id, memberId: d.memberId, amenityType: d.amenityType, delta: d.credits, recordedById: ctx.userId, notes: d.notes } });
      await writeAudit(tx, { gymId: gym.id, memberId: d.memberId, action: "AMENITY_CREDITS_GRANTED", actor: { userId: ctx.userId, role: ctx.role }, entity: "AmenityCreditBalance", entityId: b.id, after: { amenityType: d.amenityType, credits: d.credits, expiresAt: d.expiresAt } });
      return b;
    });
    if (!balance) return { ok: false as const, error: "Member not found." };
    return { ok: true as const, balance };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not grant credits.") };
  }
}

export async function redeemAmenityCredit(input: { memberId: string; amenityType: string; notes?: string }) {
  try {
    const ctx = await requireStaff();
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "amenity_credits");
    if (!["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"].includes(ctx.role)) return { ok: false as const, error: "You do not have permission to redeem credits." };
    const parsed = z.strictObject({
      memberId: z.string().uuid("Invalid member ID."),
      amenityType: z.enum(["STEAM", "SAUNA", "ICE_BATH", "INBODY"]),
      notes: z.string().max(300).optional(),
    }).safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid redemption request." };
    const d = parsed.data;
    const log = await prisma.$transaction(
      (tx) => redeemAmenityCreditTx(tx, { gymId: gym.id, memberId: d.memberId, amenityType: d.amenityType, recordedById: ctx.userId, role: ctx.role, notes: d.notes }),
      { isolationLevel: "Serializable" }
    );
    return { ok: true as const, log };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not redeem credit.") };
  }
}

export async function assignMemberSlot(memberId: string, slotId: string | null) {
  try {
    const ctx = await requireCapability("settings.manage");
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "slot_booking");
    await prisma.$transaction(
      (tx) => assignMemberSlotTx(tx, { gymId: gym.id, memberId, slotId, userId: ctx.userId, role: ctx.role }),
      { isolationLevel: "Serializable" }
    );
    revalidatePath("/settings/slots");
    revalidatePath(`/members/${memberId}`);
    return { ok: true as const };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not assign slot.") };
  }
}

export async function createGymSlot(input: { name: string; startMinuteIst: number; endMinuteIst: number; maxCapacity: number; ladiesOnly: boolean }) {
  try {
    await requireCapability("settings.manage");
    const gym = await getCurrentGym();
    await assertFeatureForAction(gym.id, "slot_booking");
    const parsed = z.strictObject({
      name: z.string().trim().min(1).max(80),
      startMinuteIst: z.number().int().min(0).max(1439),
      endMinuteIst: z.number().int().min(0).max(1439),
      maxCapacity: z.number().int().min(1).max(500),
      ladiesOnly: z.boolean(),
    }).refine((v) => isOneHourSlot(v.startMinuteIst, v.endMinuteIst), "Training slots must be exactly one hour.").safeParse(input);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid slot details." };
    const slot = await prisma.gymSlot.create({ data: { gymId: gym.id, ...parsed.data } });
    revalidatePath("/settings/slots");
    return { ok: true as const, slot };
  } catch (err) {
    return { ok: false as const, error: errMsg(err, "Could not create slot.") };
  }
}

"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff, requireCapability, AuthorizationError } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { assertFeatureForAction } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { assignMemberSlotTx, bodyMetricsSchema, isOneHourSlot, recordPosSaleTx, redeemAmenityCreditTx, saveDietPlan } from "@/lib/task5";
import { validateMealSlots } from "@/lib/diet-engine";
import { can } from "@/lib/permissions";
import { calculateBmi } from "@/lib/diet-engine";

export async function saveDietPlanAction(memberId: string, data: unknown) {
  const ctx = await requireStaff(); const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "diet_plans");
  if (!can(ctx.role, "desk.operate")) {
    const assigned = ctx.role === "TRAINER" && ctx.trainerId ? await prisma.personalTrainingSession.findFirst({ where: { gymId: gym.id, memberId, trainerId: ctx.trainerId, status: "ACTIVE" }, select: { id: true } }) : null;
    if (!assigned) throw new AuthorizationError();
  }
  const member = await prisma.member.findFirst({ where: { id: memberId, gymId: gym.id }, select: { id: true } });
  if (!member) throw new AuthorizationError("Member not found.");
  const schema = z.object({ dailyCalories: z.number().int().min(500).max(10000), proteinGrams: z.number().int().min(0).max(1000), carbsGrams: z.number().int().min(0).max(2000), fatGrams: z.number().int().min(0).max(1000), meals: z.unknown(), notes: z.string().max(1000).optional() });
  const parsed = schema.parse(data);
  if (!validateMealSlots(parsed.meals)) throw new Error("Meal slots are invalid.");
  const plan = await saveDietPlan({ gymId: gym.id, memberId, userId: ctx.userId, role: ctx.role, ...parsed, meals: parsed.meals });
  revalidatePath(`/members/${memberId}`); return { id: plan.id };
}

export async function updateMemberMetrics(memberId: string, input: { heightCm: number | null; weightKg: number | null; fitnessGoal: string; dietPreference: string }) {
  const ctx = await requireCapability("desk.operate"); const gym = await getCurrentGym();
  const parsed = bodyMetricsSchema.extend({ fitnessGoal: z.enum(["", "FAT_LOSS", "MUSCLE_GAIN", "MAINTENANCE", "STRENGTH", "GENERAL_FITNESS"]), dietPreference: z.enum(["", "VEG", "NON_VEG", "EGGETARIAN", "VEGAN"]) }).parse(input);
  const result = await prisma.member.updateMany({ where: { id: memberId, gymId: gym.id }, data: { ...parsed, fitnessGoal: (parsed.fitnessGoal || null) as any, dietPreference: (parsed.dietPreference || null) as any } });
  if (!result.count) throw new AuthorizationError("Member not found.");
  revalidatePath(`/members/${memberId}`);
}

export async function completeOnboardingMilestone(milestoneId: string, notes: string) {
  const ctx = await requireStaff(); const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "beginner_onboarding");
  if (!(ctx.role === "TRAINER" || can(ctx.role, "finance.view") || ctx.role === "FRONT_DESK")) throw new AuthorizationError();
  if (ctx.role === "TRAINER") {
    if (!ctx.trainerId) throw new AuthorizationError();
    const linked = await prisma.personalTrainingSession.findFirst({ where: { gymId: gym.id, trainerId: ctx.trainerId, member: { onboardingMilestones: { some: { id: milestoneId } } } }, select: { id: true } });
    if (!linked) throw new AuthorizationError("This member is not assigned to you.");
  }
  const result = await prisma.$transaction(async (tx) => {
    const milestone = await tx.onboardingMilestone.findFirst({ where: { id: milestoneId, gymId: gym.id }, select: { id: true, memberId: true, status: true } });
    if (!milestone) throw new AuthorizationError("Milestone not found.");
    const updated = await tx.onboardingMilestone.update({ where: { id: milestone.id }, data: { status: "COMPLETED", completedAt: new Date(), completedById: ctx.userId, notes: notes.trim().slice(0, 300) || null } });
    await writeAudit(tx, { gymId: gym.id, memberId: milestone.memberId, action: "ONBOARDING_MILESTONE_COMPLETED", actor: { userId: ctx.userId, role: ctx.role }, entity: "OnboardingMilestone", entityId: milestone.id, after: { notes: updated.notes } });
    return updated;
  });
  revalidatePath(`/members/${result.memberId}`); revalidatePath("/"); revalidatePath("/trainer-portal");
}

export async function recordPosSale(input: { itemId: string; quantity: number; paymentMode: "CASH"|"UPI"; idempotencyKey: string }) {
  const ctx = await requireCapability("desk.operate"); const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "micro_pos");
  const data = z.object({ itemId: z.string().uuid(), quantity: z.number().int().min(1).max(100), paymentMode: z.enum(["CASH","UPI"]), idempotencyKey: z.string().min(8).max(100) }).parse(input);
  try { return await prisma.$transaction((tx) => recordPosSaleTx(tx,{gymId:gym.id,...data,soldById:ctx.userId,role:ctx.role})); } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      const prior = await prisma.posSale.findUnique({ where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: data.idempotencyKey } } });
      if (prior) return prior;
    }
    throw error;
  }
}

export async function voidPosSale(saleId: string, note: string) {
  const ctx = await requireStaff(); const gym = await getCurrentGym(); await assertFeatureForAction(gym.id, "micro_pos");
  if (!can(ctx.role, "finance.view")) throw new AuthorizationError();
  await prisma.$transaction(async (tx) => {
    const sale = await tx.posSale.findFirst({ where: { id: saleId, gymId: gym.id, isReversed: false } }); if (!sale) throw new Error("Sale not found.");
    await tx.posSale.update({ where: { id: sale.id }, data: { isReversed: true, reversedAt: new Date(), reversedById: ctx.userId, notes: note.trim().slice(0,300) || null } });
    await writeAudit(tx, { gymId: gym.id, actor: { userId: ctx.userId, role: ctx.role }, action: "POS_SALE_VOIDED", entity: "PosSale", entityId: sale.id, before: { isReversed: false }, after: { isReversed: true, note: note.slice(0,300) } });
  }); revalidatePath("/pos"); revalidatePath("/cash-close");
}

export async function createPosItem(input: { name: string; category: string; unitPrice: number }) {
  const ctx = await requireCapability("settings.manage"); const gym = await getCurrentGym(); await assertFeatureForAction(gym.id, "micro_pos");
  const data = z.object({name:z.string().trim().min(1).max(80),category:z.enum(["WATER","SPROUTS","SHAKE","SUPPLEMENT","OTHER"]),unitPrice:z.number().min(0).max(100000)}).parse(input);
  await prisma.posItem.create({data:{gymId:gym.id,...data}}); revalidatePath("/pos");
}

export async function grantAmenityCredits(input:{memberId:string;amenityType:string;credits:number;expiresAt:string;notes?:string}) {
  const ctx=await requireCapability("settings.manage");const gym=await getCurrentGym();await assertFeatureForAction(gym.id,"amenity_credits");
  const d=z.object({memberId:z.string().uuid(),amenityType:z.enum(["STEAM","SAUNA","ICE_BATH","INBODY"]),credits:z.number().int().min(1).max(100),expiresAt:z.string().datetime(),notes:z.string().max(300).optional()}).parse(input);
  return prisma.$transaction(async tx=>{const member=await tx.member.findFirst({where:{id:d.memberId,gymId:gym.id},select:{id:true}});if(!member)throw new AuthorizationError("Member not found.");const balance=await tx.amenityCreditBalance.upsert({where:{gymId_memberId_amenityType:{gymId:gym.id,memberId:d.memberId,amenityType:d.amenityType}},create:{gymId:gym.id,memberId:d.memberId,amenityType:d.amenityType,remainingCredits:d.credits,expiresAt:new Date(d.expiresAt)},update:{remainingCredits:{increment:d.credits},expiresAt:new Date(d.expiresAt)}});await tx.amenityUsageLog.create({data:{gymId:gym.id,memberId:d.memberId,amenityType:d.amenityType,delta:d.credits,recordedById:ctx.userId,notes:d.notes}});await writeAudit(tx,{gymId:gym.id,memberId:d.memberId,action:"AMENITY_CREDITS_GRANTED",actor:{userId:ctx.userId,role:ctx.role},entity:"AmenityCreditBalance",entityId:balance.id,after:{amenityType:d.amenityType,credits:d.credits,expiresAt:d.expiresAt}});return balance;});
}

export async function redeemAmenityCredit(input:{memberId:string;amenityType:string;notes?:string}) {
  const ctx=await requireStaff();const gym=await getCurrentGym();await assertFeatureForAction(gym.id,"amenity_credits");
  if(!["BRANCH_MANAGER","FRONT_DESK","TRAINER"].includes(ctx.role))throw new AuthorizationError();
  const d=z.object({memberId:z.string().uuid(),amenityType:z.enum(["STEAM","SAUNA","ICE_BATH","INBODY"]),notes:z.string().max(300).optional()}).parse(input);
  return prisma.$transaction(tx=>redeemAmenityCreditTx(tx,{gymId:gym.id,memberId:d.memberId,amenityType:d.amenityType,recordedById:ctx.userId,role:ctx.role,notes:d.notes}),{isolationLevel:"Serializable"});
}

export async function assignMemberSlot(memberId:string,slotId:string|null) {
 const ctx=await requireCapability("settings.manage");const gym=await getCurrentGym();await assertFeatureForAction(gym.id,"slot_booking");
 return prisma.$transaction(tx=>assignMemberSlotTx(tx,{gymId:gym.id,memberId,slotId,userId:ctx.userId,role:ctx.role}),{isolationLevel:"Serializable"});
}

export async function createGymSlot(input:{name:string;startMinuteIst:number;endMinuteIst:number;maxCapacity:number;ladiesOnly:boolean}) {
 const ctx=await requireCapability("settings.manage");const gym=await getCurrentGym();await assertFeatureForAction(gym.id,"slot_booking");const d=z.object({name:z.string().trim().min(1).max(80),startMinuteIst:z.number().int().min(0).max(1439),endMinuteIst:z.number().int().min(0).max(1439),maxCapacity:z.number().int().min(1).max(500),ladiesOnly:z.boolean()}).refine(v=>isOneHourSlot(v.startMinuteIst,v.endMinuteIst),"Training slots must be exactly one hour.").parse(input);return prisma.gymSlot.create({data:{gymId:gym.id,...d}});
}

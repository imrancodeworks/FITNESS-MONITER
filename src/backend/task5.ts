import { prisma } from "@/backend/prisma";
import { writeAudit } from "@/backend/audit";
import { istAddDays, istStartOfDay } from "@/shared/ist-date";
import { calculateBmi, validateMealSlots, type MealSlot } from "@/backend/diet-engine";
import type { Prisma, Role } from "@prisma/client";
import type { PosPaymentMode } from "@prisma/client";
import { z } from "zod";

export const bodyMetricsSchema = z.strictObject({heightCm:z.number().min(50).max(260).nullable(),weightKg:z.number().min(20).max(350).nullable()});

export const onboardingDefinitions = [
  [1, "Orientation", "Orientation, equipment walkthrough & baseline body metrics"],
  [7, "First-week check", "First-week form check & workout split review"],
  [14, "Consistency check-in", "Consistency check-in & diet habit review"],
  [30, "Progress review", "Progress weigh-in, renewal/PT review & Google review readiness"],
] as const;

export function calculatePosTotal(unitPrice: number, quantity: number): number {
  if (!Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new Error("Invalid sale amount.");
  return Math.round(unitPrice * quantity * 100) / 100;
}
export function isOneHourSlot(startMinuteIst:number,endMinuteIst:number):boolean { return Number.isInteger(startMinuteIst)&&Number.isInteger(endMinuteIst)&&startMinuteIst>=0&&startMinuteIst<1440&&endMinuteIst>=0&&endMinuteIst<1440&&(endMinuteIst-startMinuteIst+1440)%1440===60; }

export async function assignMemberSlotTx(tx:Prisma.TransactionClient,input:{gymId:string;memberId:string;slotId:string|null;userId:string;role:Role}) {
  if(input.slotId){
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.slotId}))`;
    const slot=await tx.gymSlot.findFirst({where:{id:input.slotId,gymId:input.gymId,isActive:true}});if(!slot)throw new Error("Slot not found.");
    const count=await tx.member.count({where:{gymId:input.gymId,assignedSlotId:input.slotId,isArchived:false}});
    const already=await tx.member.findFirst({where:{id:input.memberId,gymId:input.gymId,assignedSlotId:input.slotId},select:{id:true}});
    if(count>=slot.maxCapacity&&!already)throw new Error("Slot is at capacity.");
  }
  const updated=await tx.member.updateMany({where:{id:input.memberId,gymId:input.gymId},data:{assignedSlotId:input.slotId}});if(!updated.count)throw new Error("Member not found.");
  await writeAudit(tx,{gymId:input.gymId,memberId:input.memberId,action:"MEMBER_SLOT_ASSIGNED",actor:{userId:input.userId,role:input.role},entity:"Member",entityId:input.memberId,after:{assignedSlotId:input.slotId}});
}

export async function recordPosSaleTx(tx: Prisma.TransactionClient, input: { gymId:string;itemId:string;quantity:number;paymentMode:PosPaymentMode;idempotencyKey:string;soldById:string;role:Role;notes?:string }) {
  const existing=await tx.posSale.findUnique({where:{gymId_idempotencyKey:{gymId:input.gymId,idempotencyKey:input.idempotencyKey}}});
  if(existing)return existing;
  const item=await tx.posItem.findFirst({where:{id:input.itemId,gymId:input.gymId,isActive:true}});
  if(!item)throw new Error("Item unavailable.");
  const sale=await tx.posSale.create({data:{gymId:input.gymId,itemId:item.id,itemName:item.name,category:item.category,quantity:input.quantity,unitPrice:item.unitPrice,totalAmount:calculatePosTotal(item.unitPrice,input.quantity),paymentMode:input.paymentMode,soldById:input.soldById,idempotencyKey:input.idempotencyKey,notes:input.notes||null}});
  await writeAudit(tx,{gymId:input.gymId,action:"POS_SALE_RECORDED",actor:{userId:input.soldById,role:input.role},entity:"PosSale",entityId:sale.id,after:{itemName:sale.itemName,quantity:sale.quantity,totalAmount:sale.totalAmount,paymentMode:sale.paymentMode}});
  return sale;
}

export async function redeemAmenityCreditTx(tx:Prisma.TransactionClient,input:{gymId:string;memberId:string;amenityType:string;recordedById:string;role:Role;notes?:string}) {
  const result=await tx.amenityCreditBalance.updateMany({where:{gymId:input.gymId,memberId:input.memberId,amenityType:input.amenityType,remainingCredits:{gt:0},OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}]},data:{remainingCredits:{decrement:1}}});
  if(!result.count)throw new Error("No unexpired credits available.");
  const log=await tx.amenityUsageLog.create({data:{gymId:input.gymId,memberId:input.memberId,amenityType:input.amenityType,delta:-1,recordedById:input.recordedById,notes:input.notes}});
  await writeAudit(tx,{gymId:input.gymId,memberId:input.memberId,action:"AMENITY_CREDIT_REDEEMED",actor:{userId:input.recordedById,role:input.role},entity:"AmenityUsageLog",entityId:log.id,after:{amenityType:input.amenityType,delta:-1}});
  return log;
}

export async function createOnboardingMilestones(tx: Prisma.TransactionClient, gymId: string, memberId: string, createdAt = new Date()) {
  const base = istStartOfDay(createdAt);
  await tx.onboardingMilestone.createMany({ data: onboardingDefinitions.map(([dayNumber, title, description]) => ({ gymId, memberId, dayNumber, title, description, dueDate: istAddDays(base, dayNumber - 1) })) });
}

export type SaveDietPlanInput = { gymId: string; memberId: string; userId: string; role: Role; dailyCalories: number; proteinGrams: number; carbsGrams: number; fatGrams: number; meals: MealSlot[]; notes?: string };

export async function saveDietPlanTx(tx: Prisma.TransactionClient, input: SaveDietPlanInput) {
  if (!validateMealSlots(input.meals)) throw new Error("Invalid meal slots.");
  const member = await tx.member.findFirst({ where: { id: input.memberId, gymId: input.gymId }, select: { id: true } });
  if (!member) throw new Error("Member not found in this gym.");
  await tx.dietPlan.updateMany({ where: { gymId: input.gymId, memberId: input.memberId, isActive: true }, data: { isActive: false } });
  const plan = await tx.dietPlan.create({ data: { gymId: input.gymId, memberId: input.memberId, createdById: input.userId, dailyCalories: input.dailyCalories, proteinGrams: input.proteinGrams, carbsGrams: input.carbsGrams, fatGrams: input.fatGrams, mealsJson: input.meals as unknown as Prisma.InputJsonValue, notes: input.notes?.slice(0, 1000) || null } });
  await writeAudit(tx, { gymId: input.gymId, memberId: input.memberId, actor: { userId: input.userId, role: input.role }, action: "DIET_PLAN_SAVED", entity: "DietPlan", entityId: plan.id, after: { dailyCalories: plan.dailyCalories, source: plan.source } });
  return plan;
}

export async function saveDietPlan(input: SaveDietPlanInput) {
  return prisma.$transaction((tx) => saveDietPlanTx(tx, input));
}

export { calculateBmi };

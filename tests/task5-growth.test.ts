import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { readFileSync } from "node:fs";
import { calculateBmi, validateMealSlots } from "../src/backend/diet-engine";
import { evaluateAccess } from "../src/shared/access";
import { istStartOfDay } from "../src/shared/ist-date";
import { prisma } from "../src/backend/prisma";
import { assignMemberSlotTx, bodyMetricsSchema, calculatePosTotal, createOnboardingMilestones, isOneHourSlot, recordPosSaleTx, redeemAmenityCreditTx, saveDietPlanTx } from "../src/backend/task5";
import { calculateShiftExpectedCash } from "../src/backend/cash-close";

describe("Task 5 pure security and domain checks", () => {
  it("computes BMI and rejects out-of-range body metrics", () => {
    assert.equal(calculateBmi(170, 70), 24.2);
    assert.equal(calculateBmi(49, 70), null);
    assert.equal(calculateBmi(170, 351), null);
    assert.equal(bodyMetricsSchema.safeParse({ heightCm: 49, weightKg: 70 }).success, false);
    assert.equal(bodyMetricsSchema.safeParse({ heightCm: 170, weightKg: 351 }).success, false);
  });
  it("accepts only bounded, typed meal slot arrays", () => {
    assert.equal(validateMealSlots([{slot:"Lunch",name:"Lunch",foods:["dal"],calories:500,proteinGrams:20,carbsGrams:70,fatGrams:10}]), true);
    assert.equal(validateMealSlots([{slot:"Lunch",name:"Lunch",foods:["<script>"],calories:-2,proteinGrams:20,carbsGrams:70,fatGrams:10}]), false);
    assert.equal(validateMealSlots({slot:"Lunch"}), false);
  });
  it("recomputes POS totals from catalog price and quantity", () => {
    assert.equal(calculatePosTotal(25.5,3),76.5);
    assert.throws(()=>calculatePosTotal(25.5,0),/Invalid sale amount/);
  });
  it("accepts only one-hour IST slots, including midnight wrap", () => {
    assert.equal(isOneHourSlot(540,600),true);assert.equal(isOneHourSlot(1410,30),true);assert.equal(isOneHourSlot(540,660),false);
  });
  it("blocks non-female entry only during an enabled ladies-only IST window", () => {
    const member = { isArchived:false, accessStatus:"ACTIVE", gender:"MALE", memberships:[{id:"m",startDate:new Date("2026-11-01T00:00:00Z"),endDate:new Date("2026-12-01T00:00:00Z"),fee:0,admissionFee:0,discount:0,allocations:[],plan:null}] };
    const at = new Date("2026-11-30T04:30:00Z"); // 10:00 IST
    const window = [{startMinuteIst:9*60,endMinuteIst:11*60}];
    assert.equal(evaluateAccess(member,at,{slotBookingEnabled:false,ladiesOnlyWindows:window}).allowed,true);
    assert.equal(evaluateAccess(member,at,{slotBookingEnabled:true,ladiesOnlyWindows:window}).reason,"Ladies-only training slot is active");
    assert.equal(evaluateAccess({...member,gender:"FEMALE"},at,{slotBookingEnabled:true,ladiesOnlyWindows:window}).allowed,true);
  });
  it("creates onboarding due dates at IST midnight and keeps revenue stripping on the server", () => {
    assert.equal(istStartOfDay(new Date("2026-11-30T20:00:00Z")).toISOString(),"2026-11-30T18:30:00.000Z");
    const page = readFileSync("src/app/(dashboard)/marketing/instagram/page.tsx","utf8");
    assert.match(page,/totalRevenue:\s*canViewFinance\s*\?\s*r\.totalRevenue\s*:\s*null/);
  });
  it("creates the four onboarding milestones and blocks cross-gym diet plan writes", async () => {
    const gym=await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });assert.ok(gym);
    const otherGym=await prisma.gym.findFirst({where:{id:{not:gym.id}}});assert.ok(otherGym);
    const user=await prisma.user.findFirst({where:{gymId:gym.id}});assert.ok(user);
    const suffix=`${Date.now()}`;const phone=`98${suffix.slice(-8)}`;let observed=false;
    try {
      await prisma.$transaction(async tx=>{
        const member=await tx.member.create({data:{gymId:gym.id,memberId:`T5-${suffix}`,fullName:"Task Five Rollback Fixture",phoneNumber:phone}});
        await createOnboardingMilestones(tx,gym.id,member.id,new Date("2026-11-30T20:00:00.000Z"));
        const rows=await tx.onboardingMilestone.findMany({where:{gymId:gym.id,memberId:member.id},orderBy:{dayNumber:"asc"}});
        assert.deepEqual(rows.map(r=>r.dayNumber),[1,7,14,30]);
        assert.equal(rows[0]!.dueDate.toISOString(),"2026-11-30T18:30:00.000Z");
        const meals=[{slot:"Lunch",name:"Lunch",foods:["Dal","rice"],calories:500,proteinGrams:20,carbsGrams:70,fatGrams:10}];
        await assert.rejects(()=>saveDietPlanTx(tx,{gymId:otherGym.id,memberId:member.id,userId:user.id,role:user.role,dailyCalories:2000,proteinGrams:100,carbsGrams:250,fatGrams:60,meals}),/Member not found/);
        const plan=await saveDietPlanTx(tx,{gymId:gym.id,memberId:member.id,userId:user.id,role:user.role,dailyCalories:2000,proteinGrams:100,carbsGrams:250,fatGrams:60,meals});
        assert.equal(plan.isActive,true);assert.ok(await tx.auditLog.findFirst({where:{gymId:gym.id,entity:"DietPlan",entityId:plan.id,action:"DIET_PLAN_SAVED"}}));observed=true;
        throw new Error("ROLLBACK_TASK5_FIXTURE");
      });
    } catch(error) { assert.match(String(error),/ROLLBACK_TASK5_FIXTURE/); }
    assert.equal(observed,true);
    assert.equal(await prisma.member.count({where:{gymId:gym.id,phoneNumber:phone}}),0);
  });
  it("replays POS idempotency and recomputes totals from the tenant catalog", async () => {
    const gym=await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });assert.ok(gym);const otherGym=await prisma.gym.findFirst({where:{id:{not:gym.id}}});assert.ok(otherGym);const user=await prisma.user.findFirst({where:{gymId:gym.id}});assert.ok(user);
    const key=`task5-pos-${Date.now()}`;let observed=false;
    try {
      await prisma.$transaction(async tx=>{
        const windowStart=new Date(Date.now()-1000);const windowEnd=new Date(Date.now()+10000);
        const before=await calculateShiftExpectedCash(tx,gym.id,windowStart,windowEnd);
        const item=await tx.posItem.create({data:{gymId:gym.id,name:"Rollback POS fixture",category:"WATER",unitPrice:19.95}});
        const input={gymId:gym.id,itemId:item.id,quantity:3,paymentMode:"CASH" as const,idempotencyKey:key,soldById:user.id,role:user.role};
        const first=await recordPosSaleTx(tx,input);const replay=await recordPosSaleTx(tx,input);
        assert.equal(first.id,replay.id);assert.equal(first.totalAmount,59.85);assert.equal(first.unitPrice,19.95);
        assert.equal(await calculateShiftExpectedCash(tx,gym.id,windowStart,windowEnd),before+59.85);
        await assert.rejects(()=>recordPosSaleTx(tx,{...input,gymId:otherGym.id,idempotencyKey:`${key}-cross`}),/Item unavailable/);
        assert.ok(await tx.auditLog.findFirst({where:{gymId:gym.id,entity:"PosSale",entityId:first.id,action:"POS_SALE_RECORDED"}}));observed=true;
        throw new Error("ROLLBACK_POS_FIXTURE");
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    } catch(error) { assert.match(String(error),/ROLLBACK_POS_FIXTURE/); }
    assert.equal(observed,true);assert.equal(await prisma.posSale.count({where:{gymId:gym.id,idempotencyKey:key}}),0);
  });
  it("redeems amenity credits conditionally and never allows a negative balance", async () => {
    const gym=await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });assert.ok(gym);const user=await prisma.user.findFirst({where:{gymId:gym.id}});assert.ok(user);const suffix=`${Date.now()}`;let observed=false;
    try {
      await prisma.$transaction(async tx=>{
        const member=await tx.member.create({data:{gymId:gym.id,memberId:`T5-A-${suffix}`,fullName:"Task Five Amenity Fixture",phoneNumber:`97${suffix.slice(-8)}`}});
        await tx.amenityCreditBalance.create({data:{gymId:gym.id,memberId:member.id,amenityType:"STEAM",remainingCredits:1,expiresAt:new Date(Date.now()+86400000)}});
        const input={gymId:gym.id,memberId:member.id,amenityType:"STEAM",recordedById:user.id,role:user.role};
        await redeemAmenityCreditTx(tx,input);
        await assert.rejects(()=>redeemAmenityCreditTx(tx,input),/No unexpired credits/);
        assert.equal((await tx.amenityCreditBalance.findFirstOrThrow({where:{gymId:gym.id,memberId:member.id}})).remainingCredits,0);observed=true;
        throw new Error("ROLLBACK_AMENITY_FIXTURE");
      });
    } catch(error) { assert.match(String(error),/ROLLBACK_AMENITY_FIXTURE/); }
    assert.equal(observed,true);
  });
  it("rejects a slot assignment that would exceed capacity", async () => {
    const gym=await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });assert.ok(gym);const user=await prisma.user.findFirst({where:{gymId:gym.id}});assert.ok(user);const suffix=`${Date.now()}`;let observed=false;
    try {
      await prisma.$transaction(async tx=>{
        const one=await tx.member.create({data:{gymId:gym.id,memberId:`T5-S1-${suffix}`,fullName:"Slot Fixture One",phoneNumber:`96${suffix.slice(-8)}`}});
        const two=await tx.member.create({data:{gymId:gym.id,memberId:`T5-S2-${suffix}`,fullName:"Slot Fixture Two",phoneNumber:`95${suffix.slice(-8)}`}});
        const slot=await tx.gymSlot.create({data:{gymId:gym.id,name:"Rollback Slot",startMinuteIst:540,endMinuteIst:600,maxCapacity:1}});
        await assignMemberSlotTx(tx,{gymId:gym.id,memberId:one.id,slotId:slot.id,userId:user.id,role:user.role});
        await assert.rejects(()=>assignMemberSlotTx(tx,{gymId:gym.id,memberId:two.id,slotId:slot.id,userId:user.id,role:user.role}),/at capacity/);
        assert.equal(await tx.member.count({where:{gymId:gym.id,assignedSlotId:slot.id}}),1);observed=true;throw new Error("ROLLBACK_SLOT_FIXTURE");
      });
    } catch(error) { assert.match(String(error),/ROLLBACK_SLOT_FIXTURE/); }
    assert.equal(observed,true);
  });
});

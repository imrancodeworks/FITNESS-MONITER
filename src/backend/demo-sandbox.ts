import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import type { PlanTier, Prisma, PrismaClient, Role } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { demoFeatureSettings, FEATURE_FLAGS, PLAN_CATALOG } from "@/shared/plan-catalog";
import { istAddDays, istAddMonths, istDateKey, istEndOfDay, istStartOfDay, parseIstDay } from "@/shared/ist-date";
import { lockTenantQuotaChanges } from "@/backend/entitlements";
import { writePlatformAudit } from "@/backend/platform-audit";
import { ensurePlanRules } from "@/backend/plan-rules";
import { createDemoSessionToken } from "@/backend/session";

type Db = PrismaClient | Prisma.TransactionClient;
export type DemoActor = { id: string; email: string; name?: string };
export const DEMO_GYM_SLUG = "aimrix-demo";
export const DEMO_GYM_NAME = "Aimrix Demo Fitness Club";

export class DemoSandboxError extends Error {
  constructor(message: string, public readonly status: number) { super(message); this.name = "DemoSandboxError"; }
}

function failUnlessDemo(gym: { id: string; isDemo: boolean } | null): asserts gym is { id: string; isDemo: true } {
  if (!gym || gym.isDemo !== true) throw new DemoSandboxError("FORBIDDEN", 403);
}

async function inTransaction<T>(db: Db, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return db === prisma
    ? prisma.$transaction(work, { maxWait: 15_000, timeout: 120_000 })
    : work(db as Prisma.TransactionClient);
}

async function lockDemo(tx: Prisma.TransactionClient, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`demo:${key}`}, 0)) IS NULL AS locked`;
}

async function provisionOrReadDemo(tx: Prisma.TransactionClient, targetGymId?: string) {
  if (targetGymId) {
    const target = await tx.gym.findUnique({ where: { id: targetGymId }, select: { id: true, isDemo: true } });
    failUnlessDemo(target);
    return target;
  }
  const current = await tx.gym.findUnique({ where: { slug: DEMO_GYM_SLUG }, select: { id: true, isDemo: true } });
  if (current) {
    failUnlessDemo(current);
    return current;
  }
  const now = new Date();
  return tx.gym.create({ data: {
    slug: DEMO_GYM_SLUG,
    name: DEMO_GYM_NAME,
    city: "Thiruvananthapuram",
    state: "Kerala",
    email: "demo@aimrix.example",
    phone: "+919800000000",
    address: "MG Road, Thiruvananthapuram, Kerala",
    planTier: "ENTERPRISE",
    subscriptionStatus: "ACTIVE",
    subscriptionStartsAt: istStartOfDay(now),
    subscriptionEndsAt: istEndOfDay(istAddDays(now, 365)),
    graceEndsAt: istEndOfDay(istAddDays(now, 370)),
    maxActiveMembers: PLAN_CATALOG.ENTERPRISE.maxActiveMembers,
    maxStaffUsers: PLAN_CATALOG.ENTERPRISE.maxStaffUsers,
    featureOverridesJson: {},
    isDemo: true,
  }, select: { id: true, isDemo: true } });
}

const DEMO_STAFF = [
  { role: "BRANCH_MANAGER" as const, name: "Ananya Nair", email: "manager@aimrix-demo.example" },
  { role: "FRONT_DESK" as const, name: "Arjun Menon", email: "frontdesk@aimrix-demo.example" },
  { role: "TRAINER" as const, name: "Meera Krishnan", email: "trainer@aimrix-demo.example" },
];
const MEMBER_NAMES = [
  "Aarav Menon", "Diya Nair", "Ishaan Kumar", "Ananya Pillai", "Vihaan Raj", "Meera Suresh", "Aditya Mohan", "Aadhya Das", "Arjun Babu", "Sana Fathima",
  "Rohan Nair", "Kavya Krishnan", "Devika Rajan", "Nikhil Varma", "Neha Thomas", "Rahul Das", "Maya Pillai", "Siddharth Menon", "Ira Suresh", "Vivek Kumar",
  "Lakshmi Nair", "Kiran Babu", "Akhil Mohan", "Parvathy Das", "Naveen Raj", "Zoya Fathima", "Gokul Krishnan", "Riya Thomas", "Manu Varma", "Anjali Menon",
  "Abhinav Nair", "Sreya Pillai",
];

async function seedDemo(tx: Prisma.TransactionClient, gymId: string) {
  const gym = await tx.gym.findUniqueOrThrow({ where: { id: gymId }, select: { planTier: true } });
  const passwordHash = await bcrypt.hash(randomBytes(32).toString("base64url"), 10);
  const trainer = await tx.trainer.upsert({
    where: { id: (await tx.user.findUnique({ where: { email: DEMO_STAFF[2]!.email }, select: { trainerId: true } }))?.trainerId ?? "__missing_demo_trainer__" },
    create: { gymId, name: DEMO_STAFF[2]!.name, phone: "+919810000003", email: DEMO_STAFF[2]!.email, specialization: "Strength & conditioning", baseMonthlySalary: 32_000, ptCommissionPercent: 20 },
    update: { gymId, name: DEMO_STAFF[2]!.name, phone: "+919810000003", email: DEMO_STAFF[2]!.email, specialization: "Strength & conditioning", baseMonthlySalary: 32_000, ptCommissionPercent: 20, isActive: true },
  });
  const users = new Map<Role, string>();
  for (const staff of DEMO_STAFF) {
    const existing = await tx.user.findUnique({ where: { email: staff.email }, select: { id: true, gymId: true } });
    if (existing && existing.gymId !== gymId) throw new DemoSandboxError("Demo staff email is already assigned to another gym.", 409);
    const user = await tx.user.upsert({
      where: { email: staff.email },
      create: { gymId, name: staff.name, email: staff.email, password: passwordHash, role: staff.role, isActive: true, mustChangePassword: false, ...(staff.role === "TRAINER" ? { trainerId: trainer.id } : {}) },
      update: { gymId, name: staff.name, password: passwordHash, role: staff.role, isActive: true, mustChangePassword: false, sessionVersion: { increment: 1 }, trainerId: staff.role === "TRAINER" ? trainer.id : null, organizationId: null },
      select: { id: true },
    });
    users.set(staff.role, user.id);
  }
  await tx.user.updateMany({ where: { gymId, email: { notIn: DEMO_STAFF.map((staff) => staff.email) }, isActive: true }, data: { isActive: false, sessionVersion: { increment: 1 } } });
  const managerId = users.get("BRANCH_MANAGER")!;
  const trainerId = trainer.id;

  const plans = [
    { name: "Monthly", durationMonths: 1, durationDays: null, durationUnit: "MONTHS", fee: 1500, order: 1 },
    { name: "Quarterly", durationMonths: 3, durationDays: null, durationUnit: "MONTHS", fee: 4000, order: 2 },
    { name: "Half-Yearly", durationMonths: 6, durationDays: null, durationUnit: "MONTHS", fee: 7500, order: 3 },
    { name: "Yearly", durationMonths: 12, durationDays: null, durationUnit: "MONTHS", fee: 13500, order: 4 },
    { name: "15-Day Trial Pass", durationMonths: null, durationDays: 15, durationUnit: "DAYS", fee: 600, order: 5 },
  ];
  const planRows = await Promise.all(plans.map((plan) => tx.membershipPlan.create({ data: { gymId, ...plan } })));
  const settings = demoFeatureSettings(gym.planTier);
  await tx.setting.createMany({ data: [
    ...FEATURE_FLAGS.map((key) => ({ gymId, key, value: String(settings[key]) })),
    { gymId, key: "mask_member_phones_for_staff", value: String(settings.phone_masking) },
    { gymId, key: "admissionFee", value: "250" },
    { gymId, key: "googleReviewUrl", value: "https://g.page/r/aimrix-demo/review" },
    { gymId, key: "receiptFooter", value: "Thank you for training with Aimrix Demo Fitness Club." },
  ] });

  const referenced = await tx.auditLog.findMany({ where: { member: { gymId } }, select: { memberId: true }, distinct: ["memberId"] });
  const keepIds = referenced.map((row) => row.memberId).filter((id): id is string => Boolean(id));
  await tx.member.deleteMany({ where: { gymId, ...(keepIds.length ? { id: { notIn: keepIds } } : {}) } });
  const keptMembers = keepIds.length ? await tx.member.findMany({ where: { gymId, id: { in: keepIds } }, orderBy: { createdAt: "asc" }, select: { id: true, memberId: true } }) : [];
  for (const [index, member] of keptMembers.slice(MEMBER_NAMES.length).entries()) {
    await tx.member.update({ where: { id: member.id }, data: {
      memberId: `ARCHIVE-${member.id.slice(0, 8)}`,
      fullName: `Archived demo member ${index + 1}`,
      phoneNumber: `+91${String(9890000000 + index).slice(-10)}`,
      emailAddress: null, address: null, emergencyContact: null, notes: null, isArchived: true,
      heightCm: null, weightKg: null, fitnessGoal: null, dietPreference: null, dateOfBirth: null,
      referredByMemberId: null, referralRewardStatus: "NONE", referralRewardNote: null,
      biometricId: null, accessCardNo: null, accessStatus: "ACTIVE", isRoamingAllowed: false, assignedSlotId: null,
    } });
  }
  const used = new Set(keptMembers.slice(0, MEMBER_NAMES.length).map((member) => member.memberId));
  const memberIds: string[] = [];
  const now = new Date();
  for (let i = 0; i < MEMBER_NAMES.length; i++) {
    const memberId = `DEMO-${String(i + 1).padStart(3, "0")}`;
    const prior = keptMembers.find((member) => member.memberId === memberId);
    let id = prior?.id;
    if (!id) {
      const created = await tx.member.create({ data: {
        gymId, memberId, fullName: MEMBER_NAMES[i]!, phoneNumber: `+91${9810000000 + i}`,
        gender: i % 4 === 0 ? "FEMALE" : "MALE", emailAddress: `member${i + 1}@aimrix-demo.example`,
        address: "Thiruvananthapuram, Kerala", fitnessGoal: ["FAT_LOSS", "MUSCLE_GAIN", "STRENGTH", "GENERAL_FITNESS"][i % 4] as "FAT_LOSS" | "MUSCLE_GAIN" | "STRENGTH" | "GENERAL_FITNESS",
        dietPreference: i % 3 === 0 ? "VEG" : "NON_VEG", isArchived: false,
      }, select: { id: true } });
      id = created.id;
    } else {
      await tx.member.update({ where: { id }, data: {
        memberId, fullName: MEMBER_NAMES[i]!, phoneNumber: `+91${9810000000 + i}`,
        gender: i % 4 === 0 ? "FEMALE" : "MALE", emailAddress: `member${i + 1}@aimrix-demo.example`,
        address: "Thiruvananthapuram, Kerala", fitnessGoal: ["FAT_LOSS", "MUSCLE_GAIN", "STRENGTH", "GENERAL_FITNESS"][i % 4] as "FAT_LOSS" | "MUSCLE_GAIN" | "STRENGTH" | "GENERAL_FITNESS",
        dietPreference: i % 3 === 0 ? "VEG" : "NON_VEG", isArchived: false, referredByMemberId: null,
        referralRewardStatus: "NONE", assignedSlotId: null, accessStatus: "ACTIVE", biometricId: null, accessCardNo: null,
      } });
    }
    memberIds.push(id);
    used.add(memberId);
  }
  await tx.member.updateMany({ where: { gymId, memberId: { notIn: [...used] }, isArchived: false }, data: { isArchived: true } });

  const membershipByMember = new Map<string, string>();
  for (let i = 0; i < memberIds.length; i++) {
    const startDate = istStartOfDay(istAddDays(now, -30));
    const endDate = i < 3 ? istEndOfDay(istAddDays(now, [3, 5, 7][i]!)) : istEndOfDay(istAddDays(now, 90));
    const membership = await tx.membership.create({ data: { gymId, memberId: memberIds[i]!, planId: planRows[0]!.id, startDate, endDate, fee: 1500, admissionFee: i === 0 ? 250 : 0, discount: 0 } });
    membershipByMember.set(memberIds[i]!, membership.id);
    if (i !== 4 && i !== 5) {
      const amount = i === 3 ? 600 : 1500;
      const payment = await tx.payment.create({ data: { gymId, memberId: memberIds[i]!, amount, date: istAddDays(now, -14), method: "UPI", mode: "UPI_QR", recordedById: managerId, notes: i === 3 ? "Part payment; balance due" : "Demo membership payment" } });
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, membershipId: membership.id, amount } });
    }
  }
  await tx.member.update({ where: { id: memberIds[26]! }, data: { referredByMemberId: memberIds[10]!, referralRewardStatus: "PENDING" } });
  await tx.member.update({ where: { id: memberIds[27]! }, data: { referredByMemberId: memberIds[11]!, referralRewardStatus: "PENDING" } });

  const baseMonthKey = `${istDateKey(now).slice(0, 7)}-01`;
  const baseMonth = parseIstDay(baseMonthKey)!;
  for (let offset = 5; offset >= 0; offset--) {
    const monthStart = istAddMonths(baseMonth, -offset);
    const monthEnd = istAddDays(istAddMonths(monthStart, 1), -1);
    for (let j = 0; j < 5; j++) {
      const memberId = memberIds[10 + j]!;
      const membership = await tx.membership.create({ data: { gymId, memberId, planId: planRows[j % 4]!.id, startDate: monthStart, endDate: monthEnd, fee: 1500, admissionFee: 0, discount: 0 } });
      const paymentDate = istAddDays(monthStart, 4 + j);
      const payment = await tx.payment.create({ data: { gymId, memberId, amount: 1500, date: paymentDate, method: "UPI", mode: j % 2 === 0 ? "UPI_QR" : "CASH", recordedById: managerId, notes: "Monthly membership renewal" } });
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, membershipId: membership.id, amount: 1500 } });
    }
    const ptMemberId = memberIds[18 + ((5 - offset) % 5)]!;
    const ptPackage = await tx.personalTrainingSession.create({ data: { gymId, trainerId, memberId: ptMemberId, totalSessions: 8, completedSessions: 8, startDate: monthStart, endDate: monthEnd, packageFee: 4000, trainerCommissionAmount: 800, status: "COMPLETED" } });
    await tx.payment.create({ data: { gymId, memberId: ptMemberId, ptPackageId: ptPackage.id, amount: 4000, date: istAddDays(monthStart, 12), method: "UPI", mode: "UPI_QR", recordedById: managerId, notes: "Eight-session PT package" } });
    const expenseRows = [
      ["RENT", "Gym rent", 45_000], ["ELECTRICITY_UTILITIES", "Electricity & utilities", 9_200], ["STAFF_SALARY", "Staff salary", 52_000],
      ["EQUIPMENT_MAINTENANCE", "Equipment maintenance", 3_800], ["MARKETING_ADS", "Local marketing", 6_500],
    ] as const;
    for (const [category, title, amount] of expenseRows) await tx.gymExpense.create({ data: { gymId, category, title, amount, paymentMode: "BANK_TRANSFER", expenseDate: istAddDays(monthStart, 2), recordedById: managerId, isRecurringMonthly: category === "RENT", idempotencyKey: `demo:${monthStart.toISOString().slice(0, 10)}:${category}` } });
  }

  for (let i = 0; i < 3; i++) {
    const pkg = await tx.personalTrainingSession.create({ data: { gymId, trainerId, memberId: memberIds[10 + i]!, totalSessions: 12, completedSessions: 1, startDate: istAddDays(now, -20), endDate: istAddDays(now, 70), packageFee: 6000, trainerCommissionAmount: 1200, status: "ACTIVE" } });
    const payment = await tx.payment.create({ data: { gymId, memberId: memberIds[10 + i]!, ptPackageId: pkg.id, amount: 6000, date: istAddDays(now, -18), method: "UPI", mode: "UPI_QR", recordedById: managerId, notes: "12-session personal training package" } });
    await tx.pTSessionLog.create({ data: { gymId, sessionId: pkg.id, trainerId, memberId: memberIds[10 + i]!, sessionNumber: 1, commissionAmount: 100, sessionDate: istAddDays(now, -2), notes: "Form and movement assessment" } });
    void payment;
  }

  for (let i = 0; i < 19; i++) {
    const checkIn = istAddDays(now, -(i % 2));
    await tx.attendance.create({ data: { gymId, memberId: memberIds[i]!, checkIn, date: istDateKey(checkIn), checkInType: i % 5 === 0 ? "KIOSK_QR" : "MANUAL", verifiedStatus: "ALLOWED" } });
  }
  const posts = await Promise.all([
    tx.instagramPost.create({ data: { gymId, title: "Monsoon Strength Challenge", postUrl: "https://instagram.com/p/aimrix-demo-1", postedAt: istAddDays(now, -24), views: 18_400, likes: 870, comments: 94 } }),
    tx.instagramPost.create({ data: { gymId, title: "Coach Meera: Deadlift Basics", postUrl: "https://instagram.com/reel/aimrix-demo-2", postedAt: istAddDays(now, -12), views: 26_700, likes: 1320, comments: 126 } }),
  ]);
  const leadRows = [
    { name: "Rahul Varghese", phone: "+919820000101", source: "WALK_IN" as const, status: "NEW" as const, budget: 2500 },
    { name: "Fathima Shaji", phone: "+919820000102", source: "INSTAGRAM" as const, status: "TRIAL_SCHEDULED" as const, budget: 1800, trialDate: istAddDays(now, 1) },
    { name: "Vishnu Prasad", phone: "+919820000103", source: "INSTAGRAM_AD" as const, status: "TRIAL_ATTENDED" as const, budget: 3000, instagramPostId: posts[0]!.id },
    { name: "Anu George", phone: "+919820000104", source: "GOOGLE_MAPS" as const, status: "CONTACTED" as const, budget: 1500 },
  ];
  for (const lead of leadRows) await tx.lead.create({ data: { gymId, ...lead, fitnessGoal: "Strength and general fitness", assignedTrainerId: trainerId } });

  const slot = await tx.gymSlot.create({ data: { gymId, name: "Ladies Strength · 6:00 AM", startMinuteIst: 360, endMinuteIst: 420, maxCapacity: 18, ladiesOnly: true } });
  await tx.member.update({ where: { id: memberIds[0]! }, data: { assignedSlotId: slot.id } });
  await tx.amenityCreditBalance.createMany({ data: [memberIds[0]!, memberIds[1]!, memberIds[2]!].map((memberId, index) => ({ gymId, memberId, amenityType: ["STEAM", "SAUNA", "INBODY"][index]!, remainingCredits: 2 + index, expiresAt: istEndOfDay(istAddDays(now, 60)) })) });
  await tx.amenityUsageLog.create({ data: { gymId, memberId: memberIds[0]!, amenityType: "STEAM", delta: 1, recordedById: managerId, notes: "Welcome-week steam credit" } });
  const today = istDateKey(now);
  await tx.membershipFreeze.create({ data: { gymId, membershipId: membershipByMember.get(memberIds[24]!)!, startDate: istStartOfDay(now), endDate: istEndOfDay(istAddDays(now, 7)), days: 7, reason: "Travel pause", status: "ACTIVE", createdById: managerId, idempotencyKey: "demo:freeze:member-25" } });
  for (const dayOffset of [0, 1, 2]) await tx.cashDrawerClose.create({ data: { gymId, closedById: managerId, shiftDateIst: istDateKey(istAddDays(now, -dayOffset)), windowStart: istAddDays(now, -dayOffset - 1), windowEnd: istAddDays(now, -dayOffset), countedCash: 18_500 + dayOffset * 750, expectedCash: 18_200 + dayOffset * 750, variance: 300, notes: "Routine evening close", idempotencyKey: `demo:close:${istDateKey(istAddDays(now, -dayOffset))}` } });
  const items = await Promise.all([
    tx.posItem.create({ data: { gymId, name: "Mineral water", category: "WATER", unitPrice: 30 } }),
    tx.posItem.create({ data: { gymId, name: "Banana protein shake", category: "SHAKE", unitPrice: 160 } }),
    tx.posItem.create({ data: { gymId, name: "Sprout bowl", category: "SPROUTS", unitPrice: 90 } }),
  ]);
  for (let i = 0; i < 2; i++) await tx.posSale.create({ data: { gymId, itemId: items[i]!.id, itemName: items[i]!.name, category: items[i]!.category, quantity: i + 1, unitPrice: items[i]!.unitPrice, totalAmount: items[i]!.unitPrice * (i + 1), paymentMode: i === 0 ? "CASH" : "UPI", soldById: users.get("FRONT_DESK")!, idempotencyKey: `demo:pos:${i + 1}`, soldAt: istAddDays(now, -i) } });
  for (let i = 0; i < 4; i++) {
    const memberId = memberIds[i]!;
    await tx.dietPlan.create({ data: { gymId, memberId, createdById: managerId, dailyCalories: 2100 + i * 100, proteinGrams: 130 + i * 5, carbsGrams: 220, fatGrams: 65, mealsJson: [
      { slot: "Breakfast", name: "Protein breakfast", foods: ["Idli", "Sambar", "Egg whites"], calories: 480, proteinGrams: 32, carbsGrams: 62, fatGrams: 10 },
      { slot: "Lunch", name: "Kerala lunch", foods: ["Matta rice", "Fish curry", "Vegetables"], calories: 650, proteinGrams: 42, carbsGrams: 78, fatGrams: 16 },
      { slot: "Snack", name: "Evening snack", foods: ["Banana", "Curd"], calories: 260, proteinGrams: 14, carbsGrams: 40, fatGrams: 5 },
      { slot: "Dinner", name: "Balanced dinner", foods: ["Chapati", "Paneer", "Salad"], calories: 520, proteinGrams: 36, carbsGrams: 54, fatGrams: 18 },
    ], notes: "Hydrate well; adjust portions with your coach.", isActive: true } });
    for (const dayNumber of [1, 7, 14, 30] as const) {
      const dueOffset = dayNumber === 1 ? -3 : dayNumber === 7 ? -1 : dayNumber === 14 ? 5 : 21;
      await tx.onboardingMilestone.create({ data: { gymId, memberId, dayNumber, title: `Day ${dayNumber} check-in`, description: ["Welcome and baseline measurements", "Review consistency and technique", "Adjust the training plan", "Celebrate the first month and set next goals"][([1, 7, 14, 30] as const).indexOf(dayNumber)]!, dueDate: istEndOfDay(istAddDays(now, dueOffset)), status: dayNumber === 1 ? "COMPLETED" : "PENDING", completedAt: dayNumber === 1 ? istAddDays(now, -3) : null, completedById: dayNumber === 1 ? managerId : null } });
    }
  }
  await tx.notificationLog.createMany({ data: [
    { gymId, memberId: memberIds[0]!, type: "RECEIPT", status: "SKIPPED_UNCONFIGURED", provider: "console", error: "Demo only; no message sent." },
    { gymId, memberId: memberIds[1]!, type: "EXPIRY_WARNING", status: "SKIPPED_UNCONFIGURED", provider: "console", error: "Demo only; no message sent." },
  ] });
  return { members: MEMBER_NAMES.length, memberships: (await tx.membership.count({ where: { gymId } })), payments: await tx.payment.count({ where: { gymId } }), expenses: await tx.gymExpense.count({ where: { gymId } }) };
}

export async function resetDemoGymSandbox(actor: DemoActor, ipAddress: string | null, targetGymId?: string, db: Db = prisma) {
  return inTransaction(db, async (tx) => {
    // Reject a supplied live target before locking, rate accounting, or any writes.
    if (targetGymId) {
      const requested = await tx.gym.findUnique({ where: { id: targetGymId }, select: { id: true, isDemo: true } });
      failUnlessDemo(requested);
    }
    await lockDemo(tx, targetGymId ?? DEMO_GYM_SLUG);
    const gym = await provisionOrReadDemo(tx, targetGymId);
    failUnlessDemo(gym);
    const key = `demo:reset:${actor.id}`;
    const rows = await tx.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimit" ("key", "count", "windowStart") VALUES (${key}, 1, ${new Date()})
      ON CONFLICT ("key") DO UPDATE SET "count" = CASE WHEN "RateLimit"."windowStart" < ${new Date(Date.now() - 60 * 60 * 1000)} THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < ${new Date(Date.now() - 60 * 60 * 1000)} THEN ${new Date()} ELSE "RateLimit"."windowStart" END RETURNING "count"`;
    if (Number(rows[0]?.count ?? 1) > 5) throw new DemoSandboxError("DEMO_RESET_RATE_LIMITED", 429);
    const resetNow = new Date();
    await tx.gym.update({ where: { id: gym.id }, data: {
      name: DEMO_GYM_NAME, slug: DEMO_GYM_SLUG, isDemo: true, isActive: true, subscriptionStatus: "ACTIVE",
      subscriptionStartsAt: istStartOfDay(resetNow), subscriptionEndsAt: istEndOfDay(istAddDays(resetNow, 365)), graceEndsAt: istEndOfDay(istAddDays(resetNow, 370)),
    } });

    // Delete tenant business rows in FK order. Append-only AuditLog and PlatformAuditLog are never changed.
    await tx.deviceCommand.deleteMany({ where: { gymId: gym.id } });
    await tx.biometricDevice.deleteMany({ where: { gymId: gym.id } });
    await tx.paymentClaim.deleteMany({ where: { gymId: gym.id } });
    await tx.membershipFreeze.deleteMany({ where: { gymId: gym.id } });
    await tx.posSale.deleteMany({ where: { gymId: gym.id } });
    await tx.payrollPayment.deleteMany({ where: { gymId: gym.id } });
    await tx.cashDrawerClose.deleteMany({ where: { gymId: gym.id } });
    await tx.gymExpense.deleteMany({ where: { gymId: gym.id } });
    await tx.amenityUsageLog.deleteMany({ where: { gymId: gym.id } });
    await tx.amenityCreditBalance.deleteMany({ where: { gymId: gym.id } });
    await tx.dietPlan.deleteMany({ where: { gymId: gym.id } });
    await tx.onboardingMilestone.deleteMany({ where: { gymId: gym.id } });
    await tx.retentionFollowUp.deleteMany({ where: { gymId: gym.id } });
    await tx.attendance.deleteMany({ where: { gymId: gym.id } });
    await tx.notificationLog.deleteMany({ where: { gymId: gym.id } });
    await tx.memberPasskey.deleteMany({ where: { gymId: gym.id } });
    await tx.webAuthnChallenge.deleteMany({ where: { gymId: gym.id } });
    await tx.pTSessionLog.deleteMany({ where: { gymId: gym.id } });
    await tx.paymentAllocation.deleteMany({ where: { payment: { gymId: gym.id } } });
    await tx.payment.deleteMany({ where: { gymId: gym.id } });
    await tx.membership.deleteMany({ where: { gymId: gym.id } });
    await tx.personalTrainingSession.deleteMany({ where: { gymId: gym.id } });
    await tx.lead.deleteMany({ where: { gymId: gym.id } });
    await tx.instagramPost.deleteMany({ where: { gymId: gym.id } });
    await tx.gymSlot.deleteMany({ where: { gymId: gym.id } });
    await tx.posItem.deleteMany({ where: { gymId: gym.id } });
    await tx.membershipPlan.deleteMany({ where: { gymId: gym.id } });
    await tx.setting.deleteMany({ where: { gymId: gym.id } });
    await tx.trainer.updateMany({ where: { gymId: gym.id }, data: { isActive: false } });
    const summary = await seedDemo(tx, gym.id);
    await writePlatformAudit(tx, { adminId: actor.id, actorEmail: actor.email, action: "DEMO_SANDBOX_RESET", targetGymId: gym.id, ipAddress, afterJson: summary });
    return { gymId: gym.id, slug: DEMO_GYM_SLUG, tier: (await tx.gym.findUniqueOrThrow({ where: { id: gym.id }, select: { planTier: true } })).planTier, summary };
  });
}

export async function switchDemoGymTier(gymId: string, planTier: PlanTier, actor: DemoActor, ipAddress: string | null, db: Db = prisma) {
  if (!["STARTER", "GROWTH_PRO", "ENTERPRISE"].includes(planTier)) throw new DemoSandboxError("Invalid demo tier.", 400);
  return inTransaction(db, async (tx) => {
    const requested = await tx.gym.findUnique({ where: { id: gymId }, select: { id: true, isDemo: true } });
    failUnlessDemo(requested);
    await lockDemo(tx, gymId);
    const gym = await tx.gym.findUnique({ where: { id: gymId }, select: { id: true, isDemo: true, planTier: true, maxActiveMembers: true, maxStaffUsers: true } });
    failUnlessDemo(gym);
    await lockTenantQuotaChanges(gym.id, tx);
    const before = { planTier: gym.planTier, maxActiveMembers: gym.maxActiveMembers, maxStaffUsers: gym.maxStaffUsers };
    await ensurePlanRules();
    const flags = demoFeatureSettings(planTier);
    await tx.setting.deleteMany({ where: { gymId, key: { in: [...FEATURE_FLAGS, "mask_member_phones_for_staff"] } } });
    await tx.setting.createMany({ data: [
      ...FEATURE_FLAGS.map((key) => ({ gymId, key, value: String(flags[key]) })),
      { gymId, key: "mask_member_phones_for_staff", value: String(flags.phone_masking) },
    ] });
    const after = await tx.gym.update({ where: { id: gymId }, data: { planTier, maxActiveMembers: PLAN_CATALOG[planTier].maxActiveMembers, maxStaffUsers: PLAN_CATALOG[planTier].maxStaffUsers }, select: { planTier: true, maxActiveMembers: true, maxStaffUsers: true } });
    await writePlatformAudit(tx, { adminId: actor.id, actorEmail: actor.email, action: "DEMO_TIER_SWITCHED", targetGymId: gymId, ipAddress, beforeJson: before, afterJson: after });
    return after;
  });
}

export async function launchDemoRolePreview(gymId: string, role: "BRANCH_MANAGER" | "FRONT_DESK" | "TRAINER", actor: DemoActor, ipAddress: string | null, db: Db = prisma) {
  const preview = await inTransaction(db, async (tx) => {
    const gym = await tx.gym.findUnique({ where: { id: gymId }, select: { id: true, isDemo: true, name: true, planTier: true } });
    failUnlessDemo(gym);
    if (!["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"].includes(role)) throw new DemoSandboxError("Invalid demo role.", 400);
    const user = await tx.user.findFirst({ where: { gymId, role, isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true, role: true, sessionVersion: true } });
    if (!user) throw new DemoSandboxError("Reset the demo sandbox before launching this role.", 409);
    await writePlatformAudit(tx, { adminId: actor.id, actorEmail: actor.email, action: "DEMO_ROLE_PREVIEW_LAUNCHED", targetGymId: gymId, ipAddress, afterJson: { role, userId: user.id } });
    return { ...user, gymId, gymName: gym.name, planTier: gym.planTier };
  });
  const session = await createDemoSessionToken(preview.id, preview.role, preview.sessionVersion);
  return { token: session.token, expiresAt: session.expiresAt, destination: role === "TRAINER" ? "/trainer-portal" : "/" };
}

export async function latestDemoReset(db: Db = prisma) {
  const gym = await db.gym.findUnique({ where: { slug: DEMO_GYM_SLUG }, select: { id: true, isDemo: true, name: true, planTier: true, subscriptionStatus: true, maxActiveMembers: true, maxStaffUsers: true } });
  if (!gym) return { gym: null, lastResetAt: null, slugConflict: false };
  if (!gym.isDemo) return { gym: null, lastResetAt: null, slugConflict: true };
  const last = await db.platformAuditLog.findFirst({ where: { targetGymId: gym.id, action: "DEMO_SANDBOX_RESET" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return { gym, lastResetAt: last?.createdAt ?? null, slugConflict: false };
}

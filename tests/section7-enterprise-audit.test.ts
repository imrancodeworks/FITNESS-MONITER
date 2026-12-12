import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { prisma } from "../src/backend/prisma";
import { chainBranchStats } from "../src/backend/hq";
import { canCheckInAt, membersForDevicePunches } from "../src/backend/roaming";
import { ptCommission, sessionCommission } from "../src/shared/crm";
import { istMonthRange, trainerMonthStats } from "../src/backend/trainer-stats";
import { computeStreak } from "../src/backend/member-app";
import { issueOtp, memberPassToken, signMemberLink, verifyMemberLink, verifyMemberPass, verifyOtp } from "../src/backend/member-auth";
import { assignMemberSlotTx, isOneHourSlot, redeemAmenityCreditTx } from "../src/backend/task5";
import { evaluateAccess } from "../src/shared/access";
import { istAddDays, istDateKey, istToday } from "../src/shared/ist-date";

const run = randomBytes(3).toString("hex");
let orgId = "";
let branchA: { id: string };
let branchB: { id: string };
let managerA: { id: string };
const createdMembers: string[] = [];
let seq = 0;

async function newMember(gymId: string, opts: { biometricId?: string; isRoamingAllowed?: boolean; phone?: string } = {}) {
  seq += 1;
  const m = await prisma.member.create({
    data: {
      gymId,
      memberId: `S7-${run}-${seq}`,
      fullName: `Sec7 Member ${run} ${seq}`,
      phoneNumber: opts.phone ?? `7${String(Date.now() % 1e6).padStart(6, "0")}${String(seq).padStart(3, "0")}`,
      biometricId: opts.biometricId ?? null,
      isRoamingAllowed: opts.isRoamingAllowed ?? false,
    },
    select: { id: true, gymId: true, isRoamingAllowed: true, biometricId: true },
  });
  createdMembers.push(m.id);
  return m;
}

before(async () => {
  const org = await prisma.organization.upsert({
    where: { id: "sec7-audit-org" },
    create: { id: "sec7-audit-org", name: "Sec7 Audit Org", ownerEmail: "sec7.owner@aimrix.test" },
    update: {},
    select: { id: true },
  });
  orgId = org.id;

  const base = {
    organizationId: orgId,
    planTier: "ENTERPRISE" as const,
    subscriptionStatus: "ACTIVE" as const,
    isActive: true,
    subscriptionStartsAt: istAddDays(istToday(), -30),
    subscriptionEndsAt: istAddDays(istToday(), 365),
    graceEndsAt: istAddDays(istToday(), 370),
    maxActiveMembers: 1000,
    maxStaffUsers: 50,
  };
  branchA = await prisma.gym.upsert({ where: { slug: "sec7-branch-a" }, create: { name: "Sec7 Branch A", slug: "sec7-branch-a", branchCode: "A", ...base }, update: base, select: { id: true } });
  branchB = await prisma.gym.upsert({ where: { slug: "sec7-branch-b" }, create: { name: "Sec7 Branch B", slug: "sec7-branch-b", branchCode: "B", ...base }, update: base, select: { id: true } });

  managerA = await prisma.user.upsert({
    where: { email: "sec7.mgr@aimrix.test" },
    create: { email: "sec7.mgr@aimrix.test", name: "Sec7 Mgr", role: "BRANCH_MANAGER", gymId: branchA.id, password: "not-a-login" },
    update: { gymId: branchA.id, isActive: true },
    select: { id: true },
  });
});

after(async () => {
  await prisma.member.updateMany({ where: { id: { in: createdMembers } }, data: { isArchived: true } });
  await prisma.$disconnect();
});

describe("Section 7.1: Multi-Branch HQ & Member Roaming", () => {
  it("computes consolidated & per-branch KPIs and enforces roaming + ambiguity rules", async () => {
    const beforeStats = await chainBranchStats(orgId);
    const beforeActive = beforeStats.find((s) => s.gymId === branchA.id)!.activeMembers;
    const beforeRev = beforeStats.find((s) => s.gymId === branchA.id)!.revenueThisMonth;

    const planA = await prisma.membershipPlan.create({ data: { gymId: branchA.id, name: "Plan A", durationMonths: 1, durationUnit: "MONTHS", fee: 3000 } });
    const mA = await newMember(branchA.id, { biometricId: `88${run.slice(-3)}1`, isRoamingAllowed: true });
    const mNoRoam = await newMember(branchA.id, { biometricId: `88${run.slice(-3)}2`, isRoamingAllowed: false });
    await prisma.membership.create({ data: { gymId: branchA.id, memberId: mA.id, planId: planA.id, startDate: istToday(), endDate: istAddDays(istToday(), 30), fee: 3000 } });
    await prisma.payment.create({ data: { gymId: branchA.id, memberId: mA.id, amount: 3000, mode: "CASH", method: "CASH", date: istToday(), recordedById: managerA.id } });

    const stats = await chainBranchStats(orgId);
    assert.ok(stats.length >= 2);
    const sA = stats.find((s) => s.gymId === branchA.id)!;
    assert.equal(sA.activeMembers - beforeActive, 1);
    assert.equal(sA.revenueThisMonth - beforeRev, 3000);

    // Roaming allowed vs disallowed
    assert.equal(await canCheckInAt(mA, branchB.id), true);
    assert.equal(await canCheckInAt(mNoRoam, branchB.id), false);

    // Ambiguous PIN across two sibling branches (both roaming) -> excluded from branchB lookup
    const branchC = await prisma.gym.upsert({
      where: { slug: "sec7-branch-c" },
      create: {
        organizationId: orgId,
        name: "Sec7 Branch C",
        slug: "sec7-branch-c",
        planTier: "ENTERPRISE",
        subscriptionStatus: "ACTIVE",
        isActive: true,
        subscriptionStartsAt: istToday(),
        subscriptionEndsAt: istAddDays(istToday(), 30),
        graceEndsAt: istAddDays(istToday(), 35),
      },
      update: { organizationId: orgId, isActive: true },
    });
    const dupPin = `77${run.slice(-3)}9`;
    await newMember(branchA.id, { biometricId: dupPin, isRoamingAllowed: true });
    await newMember(branchC.id, { biometricId: dupPin, isRoamingAllowed: true });
    const { byPin } = await membersForDevicePunches(branchB.id, [dupPin], []);
    assert.equal(byPin.has(dupPin), false);
  });
});

describe("Section 7.2: PT commission snapshot, 12-session rounding remainder & payroll", () => {
  it("snapshots 20% of ₹10,000 = ₹2,000 and splits 166.67 × 11 + 166.63 = 2000.00", async () => {
    const booked = ptCommission(10_000, 20);
    assert.equal(booked, 2000);

    const shares = Array.from({ length: 12 }, (_, idx) => sessionCommission(booked, 12, idx + 1));
    assert.equal(shares[0], 166.67);
    assert.equal(shares[10], 166.67);
    assert.equal(shares[11], 166.63);
    const total = Math.round(shares.reduce((a, b) => a + b, 0) * 100) / 100;
    assert.equal(total, 2000);

    const trainer = await prisma.trainer.create({
      data: { gymId: branchA.id, name: `Trainer ${run}`, phone: `+9198765${String(randomInt(10000, 99999))}`, baseMonthlySalary: 15_000, ptCommissionPercent: 20 },
    });
    const m = await newMember(branchA.id);
    const pkg = await prisma.personalTrainingSession.create({
      data: { gymId: branchA.id, trainerId: trainer.id, memberId: m.id, totalSessions: 12, startDate: istToday(), endDate: istAddDays(istToday(), 60), packageFee: 10_000, trainerCommissionAmount: booked },
    });
    await prisma.pTSessionLog.create({
      data: { gymId: branchA.id, sessionId: pkg.id, trainerId: trainer.id, memberId: m.id, sessionNumber: 1, commissionAmount: shares[0]!, sessionDate: new Date() },
    });

    const stats = await trainerMonthStats(branchA.id, istMonthRange(undefined));
    const row = stats.find((r) => r.trainerId === trainer.id)!;
    assert.equal(row.baseSalary, 15_000);
    assert.equal(row.commissionEarned, 166.67);
    assert.equal(row.netPayout, 15_166.67);
  });
});

describe("Section 7.3: Member OTP hashing, rate limit, lockout, magic link, pass & streak", () => {
  it("HMAC-hashes OTP, locks out after 5 wrong guesses, consumes on valid login, and rate-limits after 3 sends", async () => {
    const phone = `9${String(randomInt(100_000_000, 999_999_999))}`;
    const issued = await issueOtp(phone);
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const stored = await prisma.memberOtp.findFirstOrThrow({ where: { phone }, orderBy: { createdAt: "desc" } });
    assert.notEqual(stored.codeHash, issued.code);

    // Wrong guess -> false, then valid code -> true & consumedAt set
    assert.equal(await verifyOtp(phone, "000000"), false);
    assert.equal(await verifyOtp(phone, issued.code), true);
    assert.equal(await verifyOtp(phone, issued.code), false); // replay refused

    // Lockout after 5 failed attempts
    const phoneLock = `9${String(randomInt(100_000_000, 999_999_999))}`;
    const issued2 = await issueOtp(phoneLock);
    assert.equal(issued2.ok, true);
    if (!issued2.ok) return;
    for (let i = 0; i < 5; i++) assert.equal(await verifyOtp(phoneLock, "000000"), false);
    assert.equal(await verifyOtp(phoneLock, issued2.code), false); // locked out!

    // Rate-limit after 3 sends
    assert.equal((await issueOtp(phoneLock)).ok, true);
    assert.equal((await issueOtp(phoneLock)).ok, true);
    const fourth = await issueOtp(phoneLock);
    assert.equal(fourth.ok, false);

    // Magic link & rotating pass & streak
    const link = signMemberLink("mem-1");
    assert.equal(verifyMemberLink(link), "mem-1");
    const pass = memberPassToken("mem-1").token;
    assert.equal(verifyMemberPass(pass), "mem-1");

    const today = istToday();
    const days = new Set([istDateKey(today), istDateKey(istAddDays(today, -1)), istDateKey(istAddDays(today, -2))]);
    assert.equal(computeStreak(days, today), 3);
  });
});

describe("Section 7.4: Amenity credits expiry/zero balance & Slot window access denial", () => {
  it("blocks redemption when remainingCredits == 0 or expired, and blocks gate check-in outside assigned slot window", async () => {
    const m = await newMember(branchA.id);
    await prisma.amenityCreditBalance.create({
      data: { gymId: branchA.id, memberId: m.id, amenityType: "SAUNA", remainingCredits: 1, expiresAt: istAddDays(istToday(), 5) },
    });
    await prisma.$transaction((tx) => redeemAmenityCreditTx(tx, { gymId: branchA.id, memberId: m.id, amenityType: "SAUNA", recordedById: managerA.id, role: "BRANCH_MANAGER" }));

    // Zero balance rejected
    await assert.rejects(
      () => prisma.$transaction((tx) => redeemAmenityCreditTx(tx, { gymId: branchA.id, memberId: m.id, amenityType: "SAUNA", recordedById: managerA.id, role: "BRANCH_MANAGER" })),
      /No unexpired credits/
    );

    // Expired credit rejected
    await prisma.amenityCreditBalance.create({
      data: { gymId: branchA.id, memberId: m.id, amenityType: "ICE_BATH", remainingCredits: 2, expiresAt: istAddDays(istToday(), -1) },
    });
    await assert.rejects(
      () => prisma.$transaction((tx) => redeemAmenityCreditTx(tx, { gymId: branchA.id, memberId: m.id, amenityType: "ICE_BATH", recordedById: managerA.id, role: "BRANCH_MANAGER" })),
      /No unexpired credits/
    );

    // 1-hour slot validation & capacity
    assert.equal(isOneHourSlot(360, 420), true);
    assert.equal(isOneHourSlot(360, 480), false);

    const slot = await prisma.gymSlot.create({
      data: { gymId: branchA.id, name: "Morning 6-7", startMinuteIst: 360, endMinuteIst: 420, maxCapacity: 1, ladiesOnly: false },
    });
    await prisma.$transaction((tx) => assignMemberSlotTx(tx, { gymId: branchA.id, memberId: m.id, slotId: slot.id, userId: managerA.id, role: "BRANCH_MANAGER" }));

    const m2 = await newMember(branchA.id);
    await assert.rejects(
      () => prisma.$transaction((tx) => assignMemberSlotTx(tx, { gymId: branchA.id, memberId: m2.id, slotId: slot.id, userId: managerA.id, role: "BRANCH_MANAGER" })),
      /capacity/i
    );

    // Gate check-in inside 06:30 IST -> ALLOWED; outside (08:30 IST) -> DENIED
    const today = istToday();
    const insideAt = new Date(today.getTime() + 6 * 3600_000 + 30 * 60_000);
    const outsideAt = new Date(today.getTime() + 8 * 3600_000 + 30 * 60_000);
    const accessMember = {
      isArchived: false,
      accessStatus: "ACTIVE",
      gender: "MALE",
      assignedSlot: { startMinuteIst: 360, endMinuteIst: 420, ladiesOnly: false, isActive: true },
      memberships: [
        { id: randomUUID(), startDate: istAddDays(today, -5), endDate: istAddDays(today, 25), fee: 1000, admissionFee: 0, discount: 0, allocations: [{ amount: 1000 }], plan: { name: "Monthly", fee: 1000 } },
      ],
    };

    assert.equal(evaluateAccess(accessMember, insideAt, { slotBookingEnabled: true }).allowed, true);
    const outsideDecision = evaluateAccess(accessMember, outsideAt, { slotBookingEnabled: true });
    assert.equal(outsideDecision.allowed, false);
    assert.equal(outsideDecision.reason, "Outside assigned training slot window");
  });
});

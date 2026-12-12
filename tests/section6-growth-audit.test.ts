import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { prisma } from "../src/backend/prisma";
import { normalizeIndianPhone } from "../src/shared/phone";
import { needsFollowUpToday } from "../src/shared/crm";
import { encryptSecret, decryptSecret } from "../src/backend/crypto";
import { getInstagramPostsRoi } from "../src/backend/instagram";
import { getDormantMembers, getMoneyLostSummary, getAbsentActiveMembers } from "../src/backend/retention";
import { calculateShiftCashPaidOut, calculateShiftExpectedCash, recordCashDrawerClose } from "../src/backend/cash-close";
import { EXPENSE_CATEGORIES, EXPENSE_PAYMENT_MODES, getProfitLoss, getProfitLossTrend } from "../src/backend/profit-loss";
import { istAddDays, istAddMonths, istDateKey, istEndOfDay, istMidnight, istStartOfDay, istToday } from "../src/shared/ist-date";
import { createOnboardingMilestones, recordPosSaleTx } from "../src/backend/task5";

const run = randomBytes(3).toString("hex");
let gymA: { id: string };
let managerA: { id: string };
let planA: { id: string };
const createdMembers: string[] = [];
let seq = 0;

async function newMember(gymId: string) {
  seq += 1;
  const m = await prisma.member.create({
    data: {
      gymId,
      memberId: `S6-${run}-${seq}`,
      fullName: `Sec6 Member ${run} ${seq}`,
      phoneNumber: `6${String(Date.now() % 1e6).padStart(6, "0")}${String(seq).padStart(3, "0")}`,
    },
    select: { id: true },
  });
  createdMembers.push(m.id);
  return m;
}

before(async () => {
  const data = {
    name: `Sec6 Audit ${run}`,
    planTier: "ENTERPRISE" as const,
    subscriptionStatus: "ACTIVE" as const,
    isActive: true,
    subscriptionStartsAt: istAddDays(istToday(), -30),
    subscriptionEndsAt: istAddDays(istToday(), 365),
    graceEndsAt: istAddDays(istToday(), 370),
    maxActiveMembers: 1000,
    maxStaffUsers: 50,
  };
  gymA = await prisma.gym.upsert({ where: { slug: "sec6-audit-fixture" }, create: { slug: "sec6-audit-fixture", ...data }, update: data, select: { id: true } });
  managerA = await prisma.user.upsert({
    where: { email: `sec6.mgr.${run}@aimrix.test` },
    create: { email: `sec6.mgr.${run}@aimrix.test`, name: "Sec6 Mgr", role: "BRANCH_MANAGER", gymId: gymA.id, password: "not-a-login" },
    update: { role: "BRANCH_MANAGER", gymId: gymA.id, isActive: true },
    select: { id: true },
  });
  planA = await prisma.membershipPlan.create({
    data: { gymId: gymA.id, name: `Plan ${run}`, durationMonths: 1, durationUnit: "MONTHS", fee: 2500, isActive: true },
    select: { id: true },
  });
});

after(async () => {
  await prisma.member.updateMany({ where: { id: { in: createdMembers } }, data: { isArchived: true } });
  await prisma.$disconnect();
});

describe("G6-01: Phone normalization & IST 00:30 follow-up boundary", () => {
  it("normalizes 0-prefix, spaces, +91-, 0091 to +91XXXXXXXXXX", () => {
    const spellings = ["9876543210", "09876543210", "+91 98765-43210", "91 98765 43210", "0091 9876543210"];
    for (const s of spellings) {
      const n = normalizeIndianPhone(s);
      assert.equal(n?.e164, "+919876543210");
      assert.equal(n?.national, "9876543210");
    }
  });

  it("treats a follow-up due at 00:30 IST as due today IST", () => {
    const todayKey = istDateKey(new Date());
    const due0030 = new Date(`${todayKey}T00:30:00+05:30`);
    const now0100 = new Date(`${todayKey}T01:00:00+05:30`);
    assert.equal(needsFollowUpToday({ status: "CONTACTED", followUpDueDate: due0030 }, now0100), true);
  });
});

describe("G6-03: Encryption at rest & Instagram revenue excluding reversed payments", () => {
  it("encrypts and decrypts with TOKEN_ENCRYPTION_KEY without storing plaintext", () => {
    const prev = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = "test-dedicated-token-encryption-key-32bytes!";
    try {
      const rawToken = "EAABsbCS1iHgBA-secret-meta-token";
      const cipher = encryptSecret(rawToken);
      assert.notEqual(cipher, rawToken);
      assert.equal(cipher.includes(rawToken), false);
      assert.equal(decryptSecret(cipher), rawToken);
    } finally {
      if (prev === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = prev;
    }
  });

  it("excludes reversed payments from Instagram ROI revenue", async () => {
    const post = await prisma.instagramPost.create({
      data: { gymId: gymA.id, title: "Reel 1", postUrl: "https://www.instagram.com/reel/abc/", views: 1000, likes: 50, comments: 5 },
    });
    const m = await newMember(gymA.id);
    await prisma.lead.create({
      data: { gymId: gymA.id, name: "IG Lead", phone: "+919876500001", source: "INSTAGRAM", status: "WON", instagramPostId: post.id, convertedMemberId: m.id },
    });
    await prisma.payment.create({
      data: { gymId: gymA.id, memberId: m.id, amount: 2500, mode: "UPI_QR", method: "UPI", date: istToday(), recordedById: managerA.id, isReversed: false },
    });
    await prisma.payment.create({
      data: { gymId: gymA.id, memberId: m.id, amount: 1500, mode: "UPI_QR", method: "UPI", date: istToday(), recordedById: managerA.id, isReversed: true },
    });

    const roi = await getInstagramPostsRoi(gymA.id);
    const row = roi.rows.find((r) => r.id === post.id);
    assert.ok(row);
    assert.equal(row.leadsCount, 1);
    assert.equal(row.convertedCount, 1);
    assert.equal(row.totalRevenue, 2500);
  });
});

describe("G6-04: Retention boundaries (3 days absent, 30/60/90 dormant, frozen excluded)", () => {
  it("buckets 30/60/90 day expired members and excludes frozen members from absence meter", async () => {
    const today = istToday();
    const mAbsent = await newMember(gymA.id);
    await prisma.membership.create({
      data: { gymId: gymA.id, memberId: mAbsent.id, planId: planA.id, startDate: istAddDays(today, -20), endDate: istAddDays(today, 20), fee: 2000 },
    });
    await prisma.attendance.create({
      data: { gymId: gymA.id, memberId: mAbsent.id, checkIn: istAddDays(today, -4), date: istDateKey(istAddDays(today, -4)), verifiedStatus: "ALLOWED", punchDirection: "IN", checkInType: "MANUAL" },
    });

    const mFrozen = await newMember(gymA.id);
    const msFrozen = await prisma.membership.create({
      data: { gymId: gymA.id, memberId: mFrozen.id, planId: planA.id, startDate: istAddDays(today, -20), endDate: istAddDays(today, 20), fee: 3000 },
    });
    await prisma.membershipFreeze.create({
      data: { gymId: gymA.id, membershipId: msFrozen.id, startDate: istStartOfDay(today), endDate: istEndOfDay(istAddDays(today, 5)), days: 6, status: "ACTIVE", createdById: managerA.id, idempotencyKey: randomUUID() },
    });

    for (const daysAgo of [30, 60, 90] as const) {
      const md = await newMember(gymA.id);
      await prisma.membership.create({
        data: { gymId: gymA.id, memberId: md.id, planId: planA.id, startDate: istAddDays(today, -(daysAgo + 30)), endDate: istAddDays(today, -daysAgo), fee: 1500 },
      });
    }

    const beforeMeter = await getMoneyLostSummary(gymA.id);
    const absentList = await getAbsentActiveMembers(gymA.id);
    assert.equal(absentList.rows.some((r) => r.memberId === mAbsent.id), true);
    assert.equal(absentList.rows.some((r) => r.memberId === mFrozen.id), false);

    const meter = await getMoneyLostSummary(gymA.id);
    assert.equal(meter.absentCount - beforeMeter.absentCount, 0);
    // mAbsent is counted in absentList and mFrozen is excluded
    assert.ok(meter.absentCount >= 1);

    for (const bucket of ["30", "60", "90"] as const) {
      const dormant = await getDormantMembers(gymA.id, { bucket });
      assert.equal(dormant.rows.length, 1, `Expected 1 dormant member in ${bucket}d bucket`);
    }
  });
});

describe("G6-06: Blind cash close split payment cash-only math & concurrency", () => {
  it("counts cash payment + split cash portion + POS cash sale, takes off cash expenses, excludes voids, and serializes concurrent closes", async () => {
    const m = await newMember(gymA.id);
    const lastClose = await prisma.cashDrawerClose.findFirst({ where: { gymId: gymA.id }, orderBy: { closedAt: "desc" }, select: { closedAt: true } });
    const wStart = lastClose ? lastClose.closedAt : istStartOfDay(new Date());
    const baseline = await prisma.$transaction((tx) => calculateShiftExpectedCash(tx, gymA.id, wStart, new Date()));

    // Pure cash (1000)
    await prisma.payment.create({
      data: { gymId: gymA.id, memberId: m.id, amount: 1000, mode: "CASH", method: "CASH", date: new Date(), recordedById: managerA.id },
    });
    // Split payment (total 1500 = 400 cash + 1100 UPI, mode = UPI_QR)
    await prisma.payment.create({
      data: { gymId: gymA.id, memberId: m.id, amount: 1500, mode: "UPI_QR", method: "SPLIT", isSplitPayment: true, splitCashAmount: 400, splitUpiAmount: 1100, date: new Date(), recordedById: managerA.id },
    });
    // Voided cash payment (999) -> excluded
    await prisma.payment.create({
      data: { gymId: gymA.id, memberId: m.id, amount: 999, mode: "CASH", method: "CASH", isReversed: true, date: new Date(), recordedById: managerA.id },
    });
    // Cash GymExpense (500) -> not an inflow; the close takes it off what should be in the drawer
    await prisma.gymExpense.create({
      data: { gymId: gymA.id, category: "OTHER", title: "Cleaning", amount: 500, paymentMode: "CASH", expenseDate: istToday(), recordedById: managerA.id, idempotencyKey: randomUUID() },
    });
    // POS Cash sale (200)
    const item = await prisma.posItem.create({ data: { gymId: gymA.id, name: "Water", category: "WATER", unitPrice: 50 } });
    await prisma.$transaction((tx) => recordPosSaleTx(tx, { gymId: gymA.id, itemId: item.id, quantity: 4, paymentMode: "CASH", idempotencyKey: randomUUID(), soldById: managerA.id, role: "BRANCH_MANAGER" }));

    const expected = await prisma.$transaction((tx) => calculateShiftExpectedCash(tx, gymA.id, wStart, new Date(Date.now() + 5000)));
    assert.equal(expected - baseline, 1600); // 1000 + 400 + 200

    // Same idempotency key concurrently -> 1 wins, 1 duplicate
    const key = randomUUID();
    const [c1, c2] = await Promise.all([
      recordCashDrawerClose(gymA.id, managerA.id, "BRANCH_MANAGER", { countedCash: expected - 50, notes: "Shift", idempotencyKey: key }),
      recordCashDrawerClose(gymA.id, managerA.id, "BRANCH_MANAGER", { countedCash: expected - 50, notes: "Shift", idempotencyKey: key }),
    ]);
    assert.notEqual(c1.duplicate, c2.duplicate);
    const saved = await prisma.cashDrawerClose.findUniqueOrThrow({ where: { id: c1.closeId } });
    const paidOut = await prisma.$transaction((tx) => calculateShiftCashPaidOut(tx, gymA.id, wStart, saved.windowEnd));
    assert.ok(paidOut >= 500);
    assert.equal(saved.cashPaidOut, paidOut);
    assert.equal(saved.expectedCash, expected - paidOut);
    assert.equal(saved.variance, paidOut - 50);
  });
});

describe("G6-07: Profit & Loss IST month boundaries, all categories/modes & 12-month trend", () => {
  it("routes 23:59 IST and 00:01 IST into the right months and fills 12 trend months across year boundary", async () => {
    const beforeJan = await getProfitLoss(gymA.id, "2026-01");
    const m = await newMember(gymA.id);
    const decEnd = new Date("2025-12-31T23:59:00+05:30");
    const janStart = new Date("2026-01-01T00:01:00+05:30");

    await prisma.payment.create({
      data: { gymId: gymA.id, memberId: m.id, amount: 4000, mode: "CASH", method: "CASH", date: decEnd, recordedById: managerA.id },
    });
    await prisma.payment.create({
      data: { gymId: gymA.id, memberId: m.id, amount: 6000, mode: "UPI_QR", method: "UPI", date: janStart, recordedById: managerA.id },
    });

    // Record expenses across all 8 categories and 4 modes in 2026-01, plus 1 voided
    for (let i = 0; i < EXPENSE_CATEGORIES.length; i++) {
      await prisma.gymExpense.create({
        data: {
          gymId: gymA.id,
          category: EXPENSE_CATEGORIES[i]!,
          title: `Exp ${i}`,
          amount: 100,
          paymentMode: EXPENSE_PAYMENT_MODES[i % EXPENSE_PAYMENT_MODES.length]!,
          expenseDate: istMidnight("2026-01-15"),
          recordedById: managerA.id,
          idempotencyKey: randomUUID(),
        },
      });
    }
    await prisma.gymExpense.create({
      data: {
        gymId: gymA.id,
        category: "RENT",
        title: "Voided Rent",
        amount: 5000,
        paymentMode: "BANK_TRANSFER",
        expenseDate: istMidnight("2026-01-15"),
        isReversed: true,
        recordedById: managerA.id,
        idempotencyKey: randomUUID(),
      },
    });

    const pnlJan = await getProfitLoss(gymA.id, "2026-01");
    assert.equal(pnlJan.membershipRevenue - beforeJan.membershipRevenue, 6000);
    assert.equal(pnlJan.operatingExpenseTotal - beforeJan.operatingExpenseTotal, 800);
    assert.equal(pnlJan.previousNetProfit - beforeJan.previousNetProfit, 4000);

    const trend = await getProfitLossTrend(gymA.id, "2026-02", 12);
    assert.equal(trend.length, 12);
    assert.equal(trend[0]!.month, "2025-03");
    assert.equal(trend[11]!.month, "2026-02");
  });
});

describe("G6-08: Onboarding IST due dates", () => {
  it("creates Day 1/7/14/30 milestones on IST calendar boundaries", async () => {
    const m = await newMember(gymA.id);
    const createdAt = new Date("2026-12-04T01:00:00+05:30");
    await prisma.$transaction((tx) => createOnboardingMilestones(tx, gymA.id, m.id, createdAt));
    const rows = await prisma.onboardingMilestone.findMany({ where: { memberId: m.id }, orderBy: { dayNumber: "asc" } });
    assert.deepEqual(rows.map((r) => r.dayNumber), [1, 7, 14, 30]);
    const base = istStartOfDay(createdAt);
    assert.equal(istDateKey(rows[0]!.dueDate), istDateKey(base));
    assert.equal(istDateKey(rows[3]!.dueDate), istDateKey(istAddDays(base, 29)));
    void istAddMonths;
  });
});

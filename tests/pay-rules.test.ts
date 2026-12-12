/** Part-month and daily pay, cash paid out at day close, carried-over days, and same-branch database rules. */
import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/backend/prisma";
import { cancelMembership, createMembershipWithPayment, BillingError } from "../src/backend/billing";
import { calculateShiftCashPaidOut, recordCashDrawerClose } from "../src/backend/cash-close";
import { getPayroll } from "../src/backend/payroll";
import { getProfitLoss, getProfitLossTrend } from "../src/backend/profit-loss";
import { setGymSetting } from "../src/backend/gym-settings";
import { istMonthRange } from "../src/backend/trainer-stats";
import { payableDays, salaryForDays, type PayTerms } from "../src/shared/payroll";
import { istDateKey, istMidnight } from "../src/shared/ist-date";

const day = (key: string) => istMidnight(key);
const terms = (over: Partial<PayTerms>): PayTerms => ({ payType: "MONTHLY", monthlyRate: 31_000, dailyRate: 500, joinedOn: day("2025-01-01"), leftOn: null, ...over });
const tag = `PAY-${Date.now()}`;

describe("part-month pay", () => {
  const today = day("2026-12-20");
  it("pays a full month, a late joiner and an early leaver by calendar days", () => {
    assert.equal(payableDays(terms({}), "2026-12", today), 31);
    assert.equal(salaryForDays(terms({}), "2026-12", 31), 31_000);
    assert.equal(payableDays(terms({ joinedOn: day("2026-12-17") }), "2026-12", today), 15);
    assert.equal(salaryForDays(terms({}), "2026-12", 15), 15_000);
    assert.equal(payableDays(terms({ leftOn: day("2026-12-10") }), "2026-12", today), 10);
    assert.equal(payableDays(terms({ joinedOn: day("2027-01-05") }), "2026-12", today), 0);
    assert.equal(payableDays(terms({ leftOn: day("2026-11-30") }), "2026-12", today), 0);
  });
  it("counts a daily-rate worker only up to today, and nothing in a future month", () => {
    assert.equal(payableDays(terms({ payType: "DAILY" }), "2026-12", today), 20);
    assert.equal(salaryForDays(terms({ payType: "DAILY" }), "2026-12", 20), 10_000);
    assert.equal(payableDays(terms({}), "2027-01", today), 0);
  });
});

describe("gym rules in the database", () => {
  let gym: { id: string; gstin: string | null };
  let other: { id: string };
  let userId = "";
  let planId = "";
  const actor = () => ({ userId, role: "BRANCH_MANAGER" as const });
  const member = (gymId: string) => prisma.member.create({ data: { gymId, memberId: `${tag}-${randomUUID().slice(0, 8)}`, fullName: "Pay Test", phoneNumber: `+91${String(Math.floor(Math.random() * 1e10)).padStart(10, "0")}` } });
  const renew = (memberId: string, kind: "immediate" | "after-current") =>
    prisma.$transaction((tx) => createMembershipWithPayment(tx, gym, actor(), { memberId, planId, start: { kind }, discount: 0, admissionFee: 0, idempotencyKey: randomUUID(), payment: null, action: "MEMBERSHIP_RENEWED" }));
  const spans = async (memberId: string) => (await prisma.membership.findMany({ where: { memberId }, orderBy: { startDate: "asc" } })).map((m) => [istDateKey(m.startDate), istDateKey(m.endDate), m.carriedDays]);

  before(async () => {
    mock.timers.enable({ apis: ["Date"], now: day("2026-03-10").getTime() + 11 * 3_600_000 });
    gym = await prisma.gym.create({ data: { name: tag, slug: tag.toLowerCase(), planTier: "ENTERPRISE" } });
    other = await prisma.gym.create({ data: { name: `${tag}-b`, slug: `${tag.toLowerCase()}-b`, planTier: "ENTERPRISE" } });
    userId = (await prisma.user.create({ data: { gymId: gym.id, name: "Pay Manager", email: `${tag}@example.test`, password: "x", role: "BRANCH_MANAGER", monthlySalary: 31_000, joinedOn: day("2026-03-17") } })).id;
    planId = (await prisma.membershipPlan.create({ data: { gymId: gym.id, name: "Month", durationMonths: 1, durationUnit: "MONTHS", fee: 1000 } })).id;
  });
  after(async () => { mock.timers.reset(); await prisma.$disconnect(); });

  it("charges the salary sheet and Profit & Loss the same part month", async () => {
    mock.timers.setTime(day("2026-03-31").getTime() + 11 * 3_600_000);
    const [row] = await getPayroll(gym.id, istMonthRange("2026-03"));
    assert.deepEqual([row!.days, row!.salary], [15, 15_000]);
    assert.equal((await getProfitLoss(gym.id, "2026-03")).staffPayroll, 15_000);
    const trend = await getProfitLossTrend(gym.id, "2026-03", 6);
    assert.deepEqual(trend.map((t) => t.expenses), [0, 0, 0, 0, 0, 15_000]);
    mock.timers.setTime(day("2026-03-10").getTime() + 11 * 3_600_000);
  });

  it("carries unused days into a renewal that starts today, and returns them if it is cancelled", async () => {
    const m = await member(gym.id);
    await renew(m.id, "immediate"); // 10 Mar – 9 Apr
    mock.timers.setTime(day("2026-04-01").getTime() + 11 * 3_600_000);
    await prisma.$transaction((tx) => setGymSetting(tx, gym.id, "carryOverUnusedDays", "true"));
    const second = await renew(m.id, "immediate"); // 9 days left (1–9 Apr) added after 30 Apr
    assert.deepEqual(await spans(m.id), [["2026-03-10", "2026-03-31", 0], ["2026-04-01", "2026-05-09", 9]]);
    await prisma.$transaction((tx) => cancelMembership(tx, gym.id, actor(), second.membershipId, "entered by mistake"));
    assert.deepEqual(await spans(m.id), [["2026-03-10", "2026-04-09", 0]]);
    await renew(m.id, "after-current");
    await assert.rejects(renew(m.id, "immediate"), (e) => e instanceof BillingError && /already booked/.test(e.message));
  });

  it("takes cash expenses and cash salaries out of the day's expected cash", async () => {
    const from = new Date();
    mock.timers.setTime(Date.now() + 1000);
    const expense = (mode: "CASH" | "UPI", amount: number, isReversed = false) => prisma.gymExpense.create({ data: { gymId: gym.id, category: "OTHER", title: "Test", amount, paymentMode: mode, expenseDate: new Date(), recordedById: userId, isReversed, createdAt: new Date(), idempotencyKey: randomUUID() } });
    await expense("CASH", 200); await expense("UPI", 999); await expense("CASH", 50, true);
    await prisma.payrollPayment.create({ data: { gymId: gym.id, month: "2026-03", payeeType: "STAFF", payeeId: userId, payeeName: "x", baseSalary: 300, totalAmount: 300, paymentMode: "CASH", paidById: userId, paidAt: new Date() } });
    mock.timers.setTime(Date.now() + 1000);
    assert.equal(await prisma.$transaction((tx) => calculateShiftCashPaidOut(tx, gym.id, from, new Date())), 500);
    const close = await recordCashDrawerClose(gym.id, userId, "BRANCH_MANAGER", { countedCash: 0, idempotencyKey: randomUUID() });
    const row = await prisma.cashDrawerClose.findUniqueOrThrow({ where: { id: close.closeId } });
    assert.deepEqual([row.cashPaidOut, row.expectedCash, row.variance], [500, -500, 500]);
  });

  it("refuses rows that point across branches or hold impossible values", async () => {
    const outsider = await member(other.id);
    await assert.rejects(prisma.membership.create({ data: { gymId: gym.id, memberId: outsider.id, planId, startDate: new Date(), endDate: new Date(), fee: 1 } }));
    const own = await member(gym.id);
    await assert.rejects(prisma.membership.create({ data: { gymId: gym.id, memberId: own.id, planId, startDate: new Date(), endDate: new Date(), fee: -1 } }));
    await assert.rejects(prisma.membership.create({ data: { gymId: gym.id, memberId: own.id, planId, startDate: new Date(), endDate: new Date(Date.now() - 86_400_000 * 3), fee: 1 } }));
  });
});

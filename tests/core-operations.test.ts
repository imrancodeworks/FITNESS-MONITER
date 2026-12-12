import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());
import { prisma } from "../src/backend/prisma";
import { BillingError, collectPayment, createMembershipWithPayment, uniqueViolationOn, voidPayment, type PaymentInput } from "../src/backend/billing";
import { computeInclusiveGst, GYM_SAC_CODE, membershipBalance, round2, type PaymentModeValue } from "../src/shared/payments";
import { freezeMembership, unfreezeMembership } from "../src/backend/membership-freeze";
import { previewMemberImport } from "../src/backend/member-import";
import { memberCsvCell, memberExportLine } from "../src/backend/member-export";
import { resolvePayTarget } from "../src/backend/pay";
import { istAddDays, istAddMonths, istDateKey, istPlanEnd, istStartOfDay, istToday } from "../src/shared/ist-date";

/**
 * Section 4 — core gym operations and financial integrity, against the real billing,
 * freeze, import/export and pay-link code and a real PostgreSQL (row locks, unique indexes).
 * Two persistent fixture gyms are reused run after run; every member a run creates is archived at the end.
 */

const run = randomBytes(3).toString("hex");
const GSTIN = "29ABCDE1234F1Z5";
let gymA: { id: string; gstin: string | null };
let gymB: { id: string; gstin: string | null };
let manager: { userId: string; role: "BRANCH_MANAGER" };
let desk: { userId: string; role: "FRONT_DESK" };
let monthly: { id: string };
let dayPass: { id: string };
let plansB: { id: string };
const createdMembers: string[] = [];
let seq = 0;

async function fixtureGym(slug: string, gstin: string | null) {
  const data = {
    name: `Core ops fixture ${slug.slice(-1).toUpperCase()}`, planTier: "ENTERPRISE" as const, subscriptionStatus: "ACTIVE" as const, isActive: true, gstin,
    subscriptionStartsAt: istAddDays(istToday(), -30), subscriptionEndsAt: istAddDays(istToday(), 3650), graceEndsAt: istAddDays(istToday(), 3655),
    maxActiveMembers: 1_000_000, maxStaffUsers: 100,
  };
  return prisma.gym.upsert({ where: { slug }, create: { slug, ...data }, update: data, select: { id: true, gstin: true } });
}
async function fixtureUser(email: string, role: "BRANCH_MANAGER" | "FRONT_DESK", gymId: string) {
  return prisma.user.upsert({ where: { email }, create: { email, name: email, role, gymId, password: "not-a-login" }, update: { role, gymId, isActive: true }, select: { id: true } });
}
async function newMember(gymId: string, overrides: Partial<{ fullName: string; phoneNumber: string; biometricId: string }> = {}) {
  seq += 1;
  const member = await prisma.member.create({ data: {
    gymId, memberId: `CO-${run}-${seq}`, fullName: overrides.fullName ?? `Core Ops ${run} ${seq}`,
    phoneNumber: overrides.phoneNumber ?? `6${String(Date.now() % 1e6).padStart(6, "0")}${String(seq).padStart(3, "0")}`, biometricId: overrides.biometricId,
  }, select: { id: true, memberId: true, phoneNumber: true } });
  createdMembers.push(member.id);
  return member;
}
/** A membership with dues, created by the real registration/renewal engine. */
async function membershipFor(memberId: string, opts: { gym?: typeof gymA; planId?: string; start?: Date; discount?: number; admissionFee?: number; actor?: typeof manager | typeof desk; key?: string } = {}) {
  const gym = opts.gym ?? gymA;
  return prisma.$transaction((tx) => createMembershipWithPayment(tx, gym, opts.actor ?? manager, {
    memberId, planId: opts.planId ?? monthly.id, start: { kind: "on", date: opts.start ?? istToday() }, discount: opts.discount ?? 0,
    admissionFee: opts.admissionFee ?? 0, idempotencyKey: opts.key ?? null, action: "MEMBERSHIP_CREATED", payment: null,
  }));
}
const pay = (target: { membershipId: string }, input: Partial<PaymentInput>, gym = gymA, actor: typeof manager | typeof desk = manager) =>
  prisma.$transaction((tx) => collectPayment(tx, gym, actor, target, {
    amount: 0, mode: "CASH", isSplitPayment: false, splitCashAmount: null, splitUpiAmount: null, referenceNumber: "", notes: "", date: istToday(), idempotencyKey: null, ...input,
  }));
const utr = () => `${Date.now()}`.slice(-9).padStart(9, "0") + String(Math.floor(Math.random() * 1000)).padStart(3, "0");
async function balanceOf(membershipId: string) {
  const m = await prisma.membership.findUniqueOrThrow({ where: { id: membershipId }, include: { allocations: { where: { payment: { isReversed: false } } } } });
  return membershipBalance(m);
}

before(async () => {
  gymA = await fixtureGym("core-ops-fixture-a", GSTIN);
  gymB = await fixtureGym("core-ops-fixture-b", null);
  manager = { userId: (await fixtureUser("core-ops.manager@aimrix.test", "BRANCH_MANAGER", gymA.id)).id, role: "BRANCH_MANAGER" };
  desk = { userId: (await fixtureUser("core-ops.desk@aimrix.test", "FRONT_DESK", gymA.id)).id, role: "FRONT_DESK" };
  monthly = await prisma.membershipPlan.create({ data: { gymId: gymA.id, name: `Monthly ${run}`, durationMonths: 1, durationUnit: "MONTHS", fee: 11800, isActive: true }, select: { id: true } });
  dayPass = await prisma.membershipPlan.create({ data: { gymId: gymA.id, name: `10-day pass ${run}`, durationDays: 10, durationUnit: "DAYS", fee: 590, isActive: true }, select: { id: true } });
  plansB = await prisma.membershipPlan.create({ data: { gymId: gymB.id, name: `Monthly B ${run}`, durationMonths: 1, durationUnit: "MONTHS", fee: 5000, isActive: true }, select: { id: true } });
  await prisma.setting.deleteMany({ where: { gymId: gymA.id, key: "maxFrontDeskDiscountPercent" } });
});
after(async () => {
  await prisma.member.updateMany({ where: { id: { in: createdMembers } }, data: { isArchived: true } });
  await prisma.membershipPlan.updateMany({ where: { id: { in: [monthly.id, dayPass.id, plansB.id] } }, data: { isActive: false } });
  await prisma.setting.deleteMany({ where: { gymId: gymA.id, key: { in: ["maxFrontDeskDiscountPercent", "expiryWarningDays"] } } });
  await prisma.$disconnect();
});

describe("4.1 registration: MONTHS and DAYS plans, admission fee", () => {
  it("computes IST end dates and the total due on the server", async () => {
    const m1 = await newMember(gymA.id);
    const start = istAddDays(istToday(), 3);
    const months = await membershipFor(m1.id, { start, admissionFee: 500 });
    const rowM = await prisma.membership.findUniqueOrThrow({ where: { id: months.membershipId } });
    assert.equal(rowM.endDate.getTime(), istPlanEnd(start, { months: 1 }).getTime());
    assert.equal((await balanceOf(rowM.id)).totalDue, 12300);

    const m2 = await newMember(gymA.id);
    const days = await membershipFor(m2.id, { planId: dayPass.id, start });
    const rowD = await prisma.membership.findUniqueOrThrow({ where: { id: days.membershipId } });
    assert.equal(rowD.endDate.getTime(), istAddDays(start, 9).getTime(), "a 10-day pass is valid on 10 days");
    assert.equal(rowD.fee, 590);
  });
});

describe("4.2 GST-inclusive billing across every mode, partial and split", () => {
  it("records each mode with inclusive 9% CGST + 9% SGST, SAC 999723 and a matching allocation", async () => {
    const member = await newMember(gymA.id);
    const { membershipId } = await membershipFor(member.id);
    const legs: Array<[PaymentModeValue, number, string]> = [
      ["CASH", 1000, ""], ["UPI_QR", 2360, utr()], ["UPI_AUTOPAY", 1180.5, utr()], ["CARD", 999.99, `AP${run}1`.toUpperCase()], ["NETBANKING", 3000, `NB${run}XYZ`.toUpperCase()],
    ];
    let paid = 0;
    for (const [mode, amount, referenceNumber] of legs) {
      const result = await pay({ membershipId }, { amount, mode, referenceNumber });
      paid = round2(paid + amount);
      const row = await prisma.payment.findUniqueOrThrow({ where: { id: result.paymentId }, include: { allocations: true } });
      const gst = computeInclusiveGst(amount, 18);
      assert.equal(row.mode, mode);
      assert.equal(row.taxPercent, 18);
      assert.equal(row.cgstAmount, gst.cgstAmount, `${mode} CGST`);
      assert.equal(row.sgstAmount, gst.sgstAmount, `${mode} SGST`);
      assert.equal(round2(gst.baseAmount + row.cgstAmount! + row.sgstAmount!), amount, "parts add back to the total");
      assert.ok(Math.abs(row.cgstAmount! - round2((amount - amount / 1.18) / 2)) <= 0.01, "9% of the taxable value");
      assert.equal(row.sacCode, GYM_SAC_CODE);
      assert.equal(GYM_SAC_CODE, "999723");
      assert.deepEqual(row.allocations.map((a) => [a.membershipId, a.amount]), [[membershipId, amount]]);
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { gymId: gymA.id, action: "PAYMENT_RECORDED", entityId: row.id } });
      assert.equal((audit.afterJson as { amount: number }).amount, amount);
    }
    assert.equal((await balanceOf(membershipId)).balance, round2(11800 - paid), "partial payments leave the right balance");

    // Split cash + UPI: the parts must equal the total; stored as one SPLIT payment.
    const split = await pay({ membershipId }, { amount: 500, mode: "UPI_QR", isSplitPayment: true, splitCashAmount: 300, splitUpiAmount: 200, referenceNumber: utr() });
    const splitRow = await prisma.payment.findUniqueOrThrow({ where: { id: split.paymentId } });
    assert.deepEqual([splitRow.isSplitPayment, splitRow.splitCashAmount, splitRow.splitUpiAmount, splitRow.method, splitRow.amount], [true, 300, 200, "SPLIT", 500]);
    await assert.rejects(pay({ membershipId }, { amount: 500, mode: "UPI_QR", isSplitPayment: true, splitCashAmount: 300, splitUpiAmount: 150 }), /must add up/);

    // Over-collection and a fully paid membership are refused.
    const left = (await balanceOf(membershipId)).balance;
    await assert.rejects(pay({ membershipId }, { amount: left + 1 }), /exceeds outstanding balance/);
    await pay({ membershipId }, { amount: left });
    await assert.rejects(pay({ membershipId }, { amount: 1 }), /already fully paid/);
  });

  it("a gym without a GSTIN charges no GST", async () => {
    const member = await newMember(gymB.id);
    const { membershipId } = await membershipFor(member.id, { gym: gymB, planId: plansB.id });
    const result = await pay({ membershipId }, { amount: 1000 }, gymB);
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: result.paymentId } });
    assert.deepEqual([row.taxPercent, row.cgstAmount, row.sgstAmount], [0, 0, 0]);
  });
});

describe("4.2 double-submit and duplicate UTR guardrails", () => {
  it("two simultaneous submits with one idempotency key create exactly one payment", async () => {
    const member = await newMember(gymA.id);
    const { membershipId } = await membershipFor(member.id);
    const key = randomUUID();
    // Full balance each time: without the post-lock re-check the loser would fail "already fully paid".
    const results = await Promise.allSettled([pay({ membershipId }, { amount: 11800, idempotencyKey: key }), pay({ membershipId }, { amount: 11800, idempotencyKey: key })]);
    const settled = results.map((r) => (r.status === "fulfilled" ? r.value : r.reason));
    assert.ok(results.every((r) => r.status === "fulfilled"), `both resolve: ${settled.map(String).join(" | ")}`);
    const values = results.map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof pay>>>).value);
    assert.equal(values[0]!.paymentId, values[1]!.paymentId);
    assert.deepEqual(values.map((v) => v.replayed).sort(), [false, true]);
    assert.equal(await prisma.payment.count({ where: { gymId: gymA.id, idempotencyKey: key } }), 1);
    assert.equal(await prisma.paymentAllocation.count({ where: { membershipId } }), 1);
  });

  it("a UTR is unique per gym: refused twice in one gym, accepted in another, reusable after a void", async () => {
    const reference = utr();
    const [a1, a2] = [await newMember(gymA.id), await newMember(gymA.id)];
    const [mA1, mA2] = [await membershipFor(a1.id), await membershipFor(a2.id)];
    const first = await pay({ membershipId: mA1.membershipId }, { amount: 1000, mode: "UPI_QR", referenceNumber: reference });
    const dup = await pay({ membershipId: mA2.membershipId }, { amount: 1000, mode: "UPI_QR", referenceNumber: reference }).then(() => null, (err: unknown) => err);
    assert.ok(uniqueViolationOn(dup, "utrKey"), "same UTR in the same gym is refused by the per-gym unique index");

    const b = await newMember(gymB.id);
    const mB = await membershipFor(b.id, { gym: gymB, planId: plansB.id });
    await pay({ membershipId: mB.membershipId }, { amount: 1000, mode: "UPI_QR", referenceNumber: reference }, gymB);

    await prisma.$transaction((tx) => voidPayment(tx, gymA.id, manager, first.paymentId, "Wrong member selected"));
    await pay({ membershipId: mA2.membershipId }, { amount: 1000, mode: "UPI_QR", referenceNumber: reference });
  });
});

describe("4.2 discount cap", () => {
  it("front desk is held to the configured cap, managers are not, valid discounts are audited", async () => {
    await prisma.setting.upsert({ where: { gymId_key: { gymId: gymA.id, key: "maxFrontDeskDiscountPercent" } }, create: { gymId: gymA.id, key: "maxFrontDeskDiscountPercent", value: "10" }, update: { value: "10" } });
    const m = await newMember(gymA.id);
    await assert.rejects(membershipFor(m.id, { actor: desk, discount: 1771 }), (err: unknown) => err instanceof BillingError && /cannot exceed 10%/.test(err.message));
    assert.equal(await prisma.membership.count({ where: { memberId: m.id } }), 0, "nothing written");
    const ok = await membershipFor(m.id, { actor: desk, discount: 1180 });
    const granted = await prisma.auditLog.findFirstOrThrow({ where: { gymId: gymA.id, action: "DISCOUNT_GRANTED", entityId: ok.membershipId } });
    assert.equal((granted.afterJson as { percentOfDue: number }).percentOfDue, 10);
    assert.equal(granted.actorRole, "FRONT_DESK");
    const m2 = await newMember(gymA.id);
    const big = await membershipFor(m2.id, { actor: manager, discount: 5900 });
    assert.equal((await balanceOf(big.membershipId)).totalDue, 5900);
    await assert.rejects(membershipFor(m2.id, { actor: manager, discount: 11801 }), /cannot exceed/);
  });
});

describe("4.2 UPI pay link and member claims", () => {
  it("the link shows the live due, then settled once a verified claim pays it", async () => {
    const m = await newMember(gymA.id);
    const { membershipId } = await membershipFor(m.id, { start: istAddDays(istToday(), -5) });
    await pay({ membershipId }, { amount: 5000 });
    const due = await resolvePayTarget(membershipId);
    assert.deepEqual([due?.kind, due?.amount], ["DUE", 6800]);

    const claim = await prisma.paymentClaim.create({ data: { gymId: gymA.id, memberId: m.id, membershipId, amount: 6800, utr: utr() } });
    // Wrong mode, wrong UTR, wrong member: refused, claim stays pending.
    await assert.rejects(pay({ membershipId }, { amount: 6800, mode: "CASH", claimId: claim.id }), /recorded as a UPI payment/);
    await assert.rejects(pay({ membershipId }, { amount: 6800, mode: "UPI_QR", referenceNumber: utr(), claimId: claim.id }), /Use the member's UTR/);
    const other = await newMember(gymA.id);
    const otherMs = await membershipFor(other.id);
    await assert.rejects(pay({ membershipId: otherMs.membershipId }, { amount: 6800, mode: "UPI_QR", claimId: claim.id }), /another member/);
    assert.equal((await prisma.paymentClaim.findUniqueOrThrow({ where: { id: claim.id } })).status, "PENDING");

    const approved = await pay({ membershipId }, { amount: 6800, mode: "UPI_QR", claimId: claim.id });
    const verified = await prisma.paymentClaim.findUniqueOrThrow({ where: { id: claim.id } });
    assert.deepEqual([verified.status, verified.paymentId], ["VERIFIED", approved.paymentId]);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: approved.paymentId }, include: { allocations: true } });
    assert.equal(payment.referenceNumber, claim.utr);
    assert.equal(payment.allocations[0]?.amount, 6800);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: "PAYMENT_RECORDED", entityId: payment.id } }));
    await assert.rejects(pay({ membershipId: otherMs.membershipId }, { amount: 10, mode: "UPI_QR", claimId: claim.id }), /already verified or rejected/);

    const settled = await resolvePayTarget(membershipId);
    assert.equal(settled?.kind, "SETTLED", "dues cleared, a month left: the link no longer asks for money");
  });

  it("offers renewal only inside the gym's expiry-warning window", async () => {
    const m = await newMember(gymA.id);
    const { membershipId } = await membershipFor(m.id, { start: istAddMonths(istAddDays(istToday(), 5), -1) }); // ends in 5 days
    await pay({ membershipId }, { amount: 11800 });
    assert.deepEqual([(await resolvePayTarget(membershipId))?.kind, (await resolvePayTarget(membershipId))?.amount], ["RENEWAL", 11800]);
    await prisma.setting.upsert({ where: { gymId_key: { gymId: gymA.id, key: "expiryWarningDays" } }, create: { gymId: gymA.id, key: "expiryWarningDays", value: "3" }, update: { value: "3" } });
    assert.equal((await resolvePayTarget(membershipId))?.kind, "SETTLED");
    await prisma.setting.deleteMany({ where: { gymId: gymA.id, key: "expiryWarningDays" } });
  });
});

describe("4.2 renewals, voids and dues", () => {
  it("after-current renewal chains onto an active plan and restarts today for a lapsed one", async () => {
    const active = await newMember(gymA.id);
    const current = await membershipFor(active.id, { start: istAddDays(istToday(), -10) });
    const currentEnd = (await prisma.membership.findUniqueOrThrow({ where: { id: current.membershipId } })).endDate;
    const renewed = await prisma.$transaction((tx) => createMembershipWithPayment(tx, gymA, manager, { memberId: active.id, planId: monthly.id, start: { kind: "after-current" }, discount: 0, admissionFee: 0, idempotencyKey: null, action: "MEMBERSHIP_RENEWED", payment: null }));
    const next = await prisma.membership.findUniqueOrThrow({ where: { id: renewed.membershipId } });
    assert.equal(next.startDate.getTime(), istAddDays(currentEnd, 1).getTime(), "starts the day after the last day");
    assert.equal(next.endDate.getTime(), istPlanEnd(next.startDate, { months: 1 }).getTime());

    const lapsed = await newMember(gymA.id);
    await membershipFor(lapsed.id, { planId: dayPass.id, start: istAddDays(istToday(), -40) });
    const back = await prisma.$transaction((tx) => createMembershipWithPayment(tx, gymA, manager, { memberId: lapsed.id, planId: monthly.id, start: { kind: "after-current" }, discount: 0, admissionFee: 0, idempotencyKey: null, action: "MEMBERSHIP_RENEWED", payment: null }));
    assert.equal((await prisma.membership.findUniqueOrThrow({ where: { id: back.membershipId } })).startDate.getTime(), istToday().getTime(), "never back-dated silently");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "MEMBERSHIP_RENEWED", entityId: back.membershipId } });
    assert.ok((audit.beforeJson as { previousMembershipId?: string }).previousMembershipId);
  });

  it("a void keeps the row, marks it reversed with the reason, restores dues and is audited once", async () => {
    const m = await newMember(gymA.id);
    const { membershipId } = await membershipFor(m.id);
    const p = await pay({ membershipId }, { amount: 4000, mode: "UPI_QR", referenceNumber: utr() });
    assert.equal((await balanceOf(membershipId)).balance, 7800);
    await assert.rejects(prisma.$transaction((tx) => voidPayment(tx, gymB.id, manager, p.paymentId, "Other gym tries")), /Payment not found/);
    await prisma.$transaction((tx) => voidPayment(tx, gymA.id, manager, p.paymentId, "Customer disputed the charge"));
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: p.paymentId } });
    assert.deepEqual([row.isReversed, row.reversalReason, row.utrKey], [true, "Customer disputed the charge", null]);
    assert.equal((await balanceOf(membershipId)).balance, 11800, "dues restored");
    await assert.rejects(prisma.$transaction((tx) => voidPayment(tx, gymA.id, manager, p.paymentId, "Again please")), /already cancelled/);
    assert.equal(await prisma.auditLog.count({ where: { action: "PAYMENT_VOIDED", entityId: p.paymentId } }), 1);
  });
});

describe("4.2 freeze and unfreeze", () => {
  const key = () => `freeze-${randomUUID()}`;
  it("shifts the end date by the exact frozen days, refuses overlaps and bad windows", async () => {
    const m = await newMember(gymA.id);
    const { membershipId } = await membershipFor(m.id, { start: istAddDays(istToday(), -3) });
    const end0 = (await prisma.membership.findUniqueOrThrow({ where: { id: membershipId } })).endDate;
    const start = istDateKey(istAddDays(istToday(), 2));
    const finish = istDateKey(istAddDays(istToday(), 6));
    const frozen = await freezeMembership(gymA.id, manager.userId, manager.role, { membershipId, startDate: start, endDate: finish, reason: "Travel", idempotencyKey: key() });
    assert.equal(frozen.freezeDays, 5);
    assert.equal((await prisma.membership.findUniqueOrThrow({ where: { id: membershipId } })).endDate.getTime(), istAddDays(end0, 5).getTime());

    const overlap = { membershipId, startDate: istDateKey(istAddDays(istToday(), 4)), endDate: istDateKey(istAddDays(istToday(), 8)), reason: null };
    await assert.rejects(freezeMembership(gymA.id, manager.userId, manager.role, { ...overlap, idempotencyKey: key() }), /already has an active freeze/);
    await assert.rejects(freezeMembership(gymA.id, manager.userId, manager.role, { membershipId, startDate: "2027-02-30", endDate: "2027-03-02", reason: null, idempotencyKey: key() }), /real calendar dates/);
    await assert.rejects(freezeMembership(gymA.id, manager.userId, manager.role, { membershipId, startDate: istDateKey(istAddDays(istToday(), -1)), endDate: finish, reason: null, idempotencyKey: key() }), /Retroactive/);
    await assert.rejects(freezeMembership(gymA.id, manager.userId, manager.role, { membershipId, startDate: istDateKey(istAddDays(end0, 30)), endDate: istDateKey(istAddDays(end0, 35)), reason: null, idempotencyKey: key() }), /on or before the membership's last day/);
    await assert.rejects(freezeMembership(gymA.id, desk.userId, desk.role, { membershipId, startDate: start, endDate: finish, reason: null, idempotencyKey: key() }), /Only Managers/);
    assert.equal(await prisma.auditLog.count({ where: { action: "MEMBERSHIP_FROZEN", entityId: frozen.freezeId } }), 1);

    // Unfreeze before it starts: all 5 days come back off, once, even when double-clicked.
    const results = await Promise.allSettled([unfreezeMembership(gymA.id, frozen.freezeId, manager.userId, manager.role), unfreezeMembership(gymA.id, frozen.freezeId, manager.userId, manager.role)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal((await prisma.membership.findUniqueOrThrow({ where: { id: membershipId } })).endDate.getTime(), end0.getTime());
    const unfrozen = await prisma.auditLog.findFirstOrThrow({ where: { action: "MEMBERSHIP_UNFROZEN", entityId: frozen.freezeId } });
    assert.equal((unfrozen.afterJson as { unusedDaysDeducted: number }).unusedDaysDeducted, 5);
  });

  it("an early unfreeze of a running freeze returns only the unused days", async () => {
    const m = await newMember(gymA.id);
    const { membershipId } = await membershipFor(m.id, { start: istAddDays(istToday(), -10) });
    const end0 = (await prisma.membership.findUniqueOrThrow({ where: { id: membershipId } })).endDate;
    // A 6-day freeze that began 2 IST days ago (as if created then): end was pushed by 6.
    const freeze = await prisma.membershipFreeze.create({ data: { gymId: gymA.id, membershipId, startDate: istStartOfDay(istAddDays(istToday(), -2)), endDate: istAddDays(istToday(), 4), days: 6, createdById: manager.userId, idempotencyKey: key() } });
    await prisma.membership.update({ where: { id: membershipId }, data: { endDate: istAddDays(end0, 6) } });
    const result = await unfreezeMembership(gymA.id, freeze.id, manager.userId, manager.role);
    assert.equal(result.unusedDays, 4, "2 days used, 4 returned");
    assert.equal((await prisma.membership.findUniqueOrThrow({ where: { id: membershipId } })).endDate.getTime(), istAddDays(end0, 2).getTime());
  });
});

describe("4.1 CSV import validation and formula-safe export", () => {
  const header = '"Full Name","Phone","Gender","Plan Name","Start Date (YYYY-MM-DD)","Expiry Date (YYYY-MM-DD)","Amount Paid","Pending Balance","Biometric ID","Member ID"';
  const csv = (rows: string[]) => Buffer.from([header, ...rows].join("\r\n") + "\r\n");
  const row = (name: string, phone: string, opts: { bio?: string; code?: string } = {}) => `"${name}","${phone}","Male","Monthly ${run}","2026-12-01","2027-01-01","1000","0","${opts.bio ?? ""}","${opts.code ?? ""}"`;

  it("blocks a file whose rows clash with each other or with another member of this gym", async () => {
    const existing = await newMember(gymA.id, { biometricId: `BIO-${run}` });
    const p1 = `7${run.replace(/\D/g, "0").padEnd(6, "1").slice(0, 6)}001`;
    const p2 = `7${run.replace(/\D/g, "0").padEnd(6, "1").slice(0, 6)}002`;
    const p3 = `7${run.replace(/\D/g, "0").padEnd(6, "1").slice(0, 6)}003`;
    const preview = await previewMemberImport(gymA.id, csv([
      row("Asha One", p1), row("Asha Two", p1),                                 // same phone twice in the file
      row("Code One", p2, { code: `IMP-${run}` }), row("Code Two", p3, { code: `imp-${run}` }), // same member ID (any case)
      row("Taken Code", `7${p2.slice(1, 7)}009`, { code: existing.memberId }),  // member ID of another member
      row("Taken Bio", `7${p2.slice(1, 7)}008`, { bio: `BIO-${run}` }),         // fingerprint slot of another member
      row("Re-import", existing.phoneNumber),                                    // same phone as an existing member: skipped
    ]), "members.csv");
    const byName = new Map(preview.rows.map((r) => [r.name, r]));
    for (const name of ["Asha One", "Asha Two"]) assert.match(byName.get(name)!.message, /Phone appears more than once/);
    for (const name of ["Code One", "Code Two"]) assert.match(byName.get(name)!.message, /Member ID appears more than once/);
    assert.match(byName.get("Taken Code")!.message, /already belongs to another member/);
    assert.match(byName.get("Taken Bio")!.message, /already assigned to another member/);
    assert.equal(byName.get("Re-import")!.status, "duplicate");
    assert.equal(preview.errorCount, 6, "the import route refuses to commit while errorCount > 0");
    assert.equal(preview.validCount, 0);
  });

  it("neutralizes formulas in names on the way in and on the way out", async () => {
    const preview = await previewMemberImport(gymA.id, csv([row("=cmd|' /C calc'!A0", `7${String(Date.now()).slice(-9)}`)]), "members.csv");
    assert.equal(preview.valid[0]?.fullName, "'=cmd|' /C calc'!A0");
    for (const evil of ["=cmd|' /C calc'!A0", "+SUM(1,2)", "-2+3", "@SUM(A1)", "\t=1+1"]) {
      const cell = memberCsvCell(evil);
      assert.ok(cell.startsWith(`"'`), `${JSON.stringify(evil)} → ${cell}`);
    }
    const m = await newMember(gymA.id, { fullName: "+SUM(1,2)" });
    const line = memberExportLine({ id: m.id, memberId: m.memberId, fullName: "+SUM(1,2)", phoneNumber: m.phoneNumber, memberships: [] });
    assert.equal(line.split(",")[1], `"'+SUM(1`);
    assert.ok(line.includes(`"'+SUM(1,2)"`));
  });
});

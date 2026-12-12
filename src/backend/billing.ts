import { Prisma, type Gym } from "@prisma/client";
import { writeAudit, type AuditActor } from "@/backend/audit";
import { ptBalance, ptPackageLabel } from "@/shared/crm";
import {
  GYM_GST_RATE,
  GYM_SAC_CODE,
  computeInclusiveGst,
  formatINR,
  isUpiMode,
  legacyMethodFor,
  membershipBalance,
  round2,
  validateReference,
  type PaymentModeValue,
} from "@/shared/payments";
import { istAddDays, istDayDiff, istPlanEnd, istToday } from "@/shared/ist-date";
import { getGymSetting } from "@/backend/gym-settings";

/**
 * Single billing engine for every money-moving desk flow: "Record payment",
 * membership renewal and new-member registration. All amounts, GST, balances
 * and expiry dates are computed here from database records — the browser only
 * sends references (ids), the amount being collected and the chosen options.
 *
 * Every function takes the interactive-transaction client so the membership,
 * payment, allocation and audit rows commit or roll back together.
 */

type Tx = Prisma.TransactionClient;

/** A user-facing validation failure (rolls the transaction back). */
export class BillingError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

const MAX_AMOUNT = 10_000_000;
const MAX_CUSTOM_START_OFFSET_DAYS = 400;

// ─── Payments ───────────────────────────────────────────────

export interface PaymentInput {
  amount: number;
  mode: PaymentModeValue;
  isSplitPayment: boolean;
  splitCashAmount: number | null;
  splitUpiAmount: number | null;
  referenceNumber: string;
  notes: string;
  date: Date;
  idempotencyKey: string | null;
  /** Member-submitted UTR claim being verified by this payment. */
  claimId?: string | null;
}

export type PaymentTarget = { membershipId: string } | { ptPackageId: string };

export interface CollectedPayment {
  paymentId: string;
  memberId: string;
  /** True when this idempotency key was already used: nothing new was written. */
  replayed: boolean;
  receipt: {
    phone: string;
    name: string;
    planName: string;
    membershipId: string | null;
    ptPackageId: string | null;
  } | null;
}

function assertAmount(n: number, field = "amount"): number {
  if (!Number.isFinite(n) || n <= 0) throw new BillingError("Enter an amount greater than ₹0.", field);
  if (n > MAX_AMOUNT) throw new BillingError("Amount is too large.", field);
  if (Math.abs(round2(n) - n) > 1e-9) throw new BillingError("Use at most 2 decimal places.", field);
  return round2(n);
}

/**
 * Records one payment against a membership or PT package. Locks the target
 * row (SELECT … FOR UPDATE) so concurrent desks can never over-collect, caps
 * the amount at the outstanding balance, splits GST from the gym's own GSTIN,
 * and writes the audit entry — all inside the caller's transaction.
 */
export async function collectPayment(
  tx: Tx,
  gym: Pick<Gym, "id" | "gstin">,
  actor: AuditActor,
  target: PaymentTarget,
  input: PaymentInput,
): Promise<CollectedPayment> {
  if (input.idempotencyKey) {
    const existing = await tx.payment.findUnique({
      where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: input.idempotencyKey } },
      select: { id: true, memberId: true },
    });
    if (existing) return { paymentId: existing.id, memberId: existing.memberId, replayed: true, receipt: null };
  }

  const amount = assertAmount(input.amount);
  if (input.isSplitPayment) {
    const cash = assertAmount(input.splitCashAmount ?? 0, "splitCashAmount");
    const upi = assertAmount(input.splitUpiAmount ?? 0, "splitUpiAmount");
    if (Math.abs(round2(cash + upi) - amount) > 0.001) throw new BillingError("Split amounts must add up to the total.", "amount");
  }
  // A member-submitted UPI claim is verified by exactly one payment: the claim must still be
  // pending in this gym, and the payment carries the member's own UTR over UPI. Locking the claim
  // row means a parallel "Reject" or second "Verify" waits and then finds it already handled.
  let claim: { memberId: string; utr: string } | null = null;
  if (input.claimId) {
    const rows = await tx.$queryRaw<{ memberId: string; utr: string; status: string }[]>`
      SELECT "memberId", "utr", "status" FROM "PaymentClaim"
      WHERE "id" = ${input.claimId} AND "gymId" = ${gym.id}
      FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new BillingError("That UPI claim was not found.");
    if (row.status !== "PENDING") throw new BillingError("That UPI claim was already verified or rejected.");
    if (!isUpiMode(input.mode)) throw new BillingError("A member's UPI claim is recorded as a UPI payment.", "referenceNumber");
    claim = { memberId: row.memberId, utr: row.utr };
  }
  const referenceNumber = (input.referenceNumber.trim() || claim?.utr || "").toUpperCase();
  if (claim && referenceNumber !== claim.utr) throw new BillingError(`Use the member's UTR ${claim.utr} for this payment.`, "referenceNumber");
  const refError = validateReference(referenceNumber, input.mode);
  if (refError) throw new BillingError(refError, "referenceNumber");

  let resolved: {
    memberId: string;
    balance: number;
    label: string;
    member: { fullName: string; phoneNumber: string };
    membershipId: string | null;
    ptPackageId: string | null;
  };

  if ("ptPackageId" in target) {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "PersonalTrainingSession"
      WHERE "id" = ${target.ptPackageId} AND "gymId" = ${gym.id}
      FOR UPDATE`;
    if (locked.length === 0) throw new BillingError("PT package not found.");
    const pkg = await tx.personalTrainingSession.findUniqueOrThrow({
      where: { id: target.ptPackageId },
      include: {
        payments: { where: { isReversed: false }, select: { amount: true } },
        member: { select: { fullName: true, phoneNumber: true } },
        trainer: { select: { name: true } },
      },
    });
    if (pkg.status === "CANCELLED") throw new BillingError("This PT package was cancelled.");
    resolved = {
      memberId: pkg.memberId,
      balance: ptBalance(pkg.packageFee, pkg.payments).balance,
      label: ptPackageLabel(pkg.totalSessions, pkg.trainer.name),
      member: pkg.member,
      membershipId: null,
      ptPackageId: pkg.id,
    };
  } else {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Membership"
      WHERE "id" = ${target.membershipId} AND "gymId" = ${gym.id}
      FOR UPDATE`;
    if (locked.length === 0) throw new BillingError("Membership not found.");
    const membership = await tx.membership.findUniqueOrThrow({
      where: { id: target.membershipId },
      include: {
        allocations: { where: { payment: { isReversed: false } } },
        member: { select: { fullName: true, phoneNumber: true } },
        plan: { select: { name: true } },
      },
    });
    resolved = {
      memberId: membership.memberId,
      balance: membershipBalance(membership).balance,
      label: membership.plan?.name ?? "Membership",
      member: membership.member,
      membershipId: membership.id,
      ptPackageId: null,
    };
  }

  // A duplicate submit that waited on the row lock above sees the first one's payment now.
  if (input.idempotencyKey) {
    const raced = await tx.payment.findUnique({
      where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: input.idempotencyKey } },
      select: { id: true, memberId: true },
    });
    if (raced) return { paymentId: raced.id, memberId: raced.memberId, replayed: true, receipt: null };
  }
  if (claim && claim.memberId !== resolved.memberId) throw new BillingError("That UPI claim belongs to another member.");

  if (resolved.balance <= 0) {
    throw new BillingError(resolved.ptPackageId ? "This PT package is already fully paid." : "Membership is already fully paid.");
  }
  if (amount - resolved.balance > 0.001) {
    throw new BillingError(`Amount exceeds outstanding balance (${formatINR(resolved.balance)}).`, "amount");
  }

  // GST from THIS gym's registration (18% inclusive when it has a GSTIN).
  const gst = computeInclusiveGst(amount, gym.gstin ? GYM_GST_RATE : 0);
  // One live payment per UTR per gym (unique index on utrKey).
  const utrKey = referenceNumber && input.mode !== "CASH" ? referenceNumber : null;

  const payment = await tx.payment.create({
    data: {
      gym: { connect: { id: gym.id } },
      member: { connect: { id: resolved.memberId } },
      recordedBy: { connect: { id: actor.userId } },
      amount,
      date: input.date,
      mode: input.mode,
      method: legacyMethodFor(input.mode, input.isSplitPayment),
      referenceNumber: referenceNumber || null,
      utrKey,
      idempotencyKey: input.idempotencyKey,
      notes: input.notes?.trim().slice(0, 500) || null,
      taxPercent: gst.taxPercent,
      cgstAmount: gst.cgstAmount,
      sgstAmount: gst.sgstAmount,
      sacCode: GYM_SAC_CODE,
      isSplitPayment: input.isSplitPayment,
      splitCashAmount: input.isSplitPayment ? round2(input.splitCashAmount ?? 0) : null,
      splitUpiAmount: input.isSplitPayment ? round2(input.splitUpiAmount ?? 0) : null,
      ...(resolved.ptPackageId
        ? { ptPackage: { connect: { id: resolved.ptPackageId } } }
        : { allocations: { create: { amount, membership: { connect: { id: resolved.membershipId! } } } } }),
    },
    select: { id: true },
  });

  if (input.claimId && claim) {
    // Member-submitted UTR from the tap-to-pay page is now verified (row locked above).
    await tx.paymentClaim.updateMany({
      where: { id: input.claimId, gymId: gym.id, status: "PENDING" },
      data: { status: "VERIFIED", paymentId: payment.id, reviewedAt: new Date() },
    });
  }

  await writeAudit(tx, {
    gymId: gym.id,
    action: "PAYMENT_RECORDED",
    actor,
    memberId: resolved.memberId,
    entity: "Payment",
    entityId: payment.id,
    before: { balance: resolved.balance },
    after: {
      amount,
      balanceAfter: round2(resolved.balance - amount),
      mode: input.mode,
      date: input.date,
      split: input.isSplitPayment ? { cash: input.splitCashAmount, upi: input.splitUpiAmount } : null,
      referenceNumber: referenceNumber || null,
      gst,
      membershipId: resolved.membershipId,
      ptPackageId: resolved.ptPackageId,
      claimId: input.claimId ?? null,
    },
  });

  return {
    paymentId: payment.id,
    memberId: resolved.memberId,
    replayed: false,
    receipt: {
      phone: resolved.member.phoneNumber,
      name: resolved.member.fullName,
      planName: resolved.label,
      membershipId: resolved.membershipId,
      ptPackageId: resolved.ptPackageId,
    },
  };
}

// ─── Memberships (renewal / registration) ───────────────────

export type StartOption =
  | { kind: "immediate" }
  | { kind: "after-current" }
  | { kind: "custom"; date: Date }
  /** Registration: the start date picked on the new-member form. */
  | { kind: "on"; date: Date };

export interface MembershipInput {
  memberId: string;
  planId: string;
  start: StartOption;
  discount: number;
  /** Charge the gym's admission fee (registration only). Amount comes from gym settings. */
  admissionFee: number;
  idempotencyKey: string | null;
  /** Optional amount collected now; mode etc. as for a desk payment (claimId: a renewal paid by a member's UPI claim). */
  payment: Omit<PaymentInput, "idempotencyKey" | "date"> | null;
  action: "MEMBERSHIP_CREATED" | "MEMBERSHIP_RENEWED";
}

export interface CreatedMembership {
  membershipId: string;
  memberId: string;
  paymentId: string | null;
  replayed: boolean;
  receipt: CollectedPayment["receipt"];
}

/**
 * Creates a membership (dates and fee computed from the gym's plan) and,
 * optionally, collects a first payment against it — in one transaction.
 * Locks the member row so concurrent renewals serialise and "after current
 * expiry" always sees the latest membership.
 */
export async function createMembershipWithPayment(
  tx: Tx,
  gym: Pick<Gym, "id" | "gstin">,
  actor: AuditActor,
  input: MembershipInput,
): Promise<CreatedMembership> {
  if (input.idempotencyKey) {
    const existing = await tx.membership.findUnique({
      where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: input.idempotencyKey } },
      select: { id: true, memberId: true },
    });
    if (existing) {
      return { membershipId: existing.id, memberId: existing.memberId, paymentId: null, replayed: true, receipt: null };
    }
  }

  const lockedMember = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Member" WHERE "id" = ${input.memberId} AND "gymId" = ${gym.id} FOR UPDATE`;
  if (lockedMember.length === 0) throw new BillingError("Member not found.");

  const plan = await tx.membershipPlan.findFirst({ where: { id: input.planId, gymId: gym.id } });
  if (!plan) throw new BillingError("Select a valid plan.", "planId");
  if (!plan.isActive && input.action === "MEMBERSHIP_CREATED") throw new BillingError("That plan is no longer offered.", "planId");
  if (!plan.durationMonths && !plan.durationDays) throw new BillingError("This plan has no duration configured.", "planId");

  const today = istToday();
  const current = await tx.membership.findFirst({
    where: { memberId: input.memberId, gymId: gym.id },
    orderBy: { endDate: "desc" },
    select: { id: true, endDate: true },
  });

  let startDate: Date;
  switch (input.start.kind) {
    case "after-current": {
      // Chains exactly onto the current plan (its end date is its last day). A plan that has
      // already lapsed restarts today: an "after expiry" renewal never back-dates silently —
      // back-dating is only possible with an explicit, audited custom start date.
      const next = current ? istAddDays(current.endDate, 1) : today;
      startDate = next.getTime() > today.getTime() ? next : today;
      break;
    }
    case "custom":
    case "on":
      startDate = input.start.date;
      break;
    default:
      startDate = today;
  }
  const offsetDays = Math.abs(startDate.getTime() - today.getTime()) / 86_400_000;
  if (offsetDays > MAX_CUSTOM_START_OFFSET_DAYS) throw new BillingError("Start date is too far from today.", "startDate");

  // "Start today" with days still left: when the gym carries them over, the running plan ends
  // yesterday and those days are added to the new one, so none are lost and none count twice.
  let carry: { id: string; days: number; endDate: Date } | null = null;
  if (input.start.kind === "immediate" && (await getGymSetting(gym.id, "carryOverUnusedDays", tx)) === "true") {
    const plans = await tx.membership.findMany({
      where: { memberId: input.memberId, gymId: gym.id, endDate: { gte: today } },
      select: { id: true, startDate: true, endDate: true, freezes: { where: { endDate: { gte: today } }, select: { id: true } } },
    });
    const running = plans.filter((p) => p.startDate.getTime() <= today.getTime());
    if (plans.length > running.length) throw new BillingError("A renewal is already booked. Choose After Current Expiry, or cancel the booked plan first.", "renewalOption");
    if (running.length) {
      const last = running.reduce((a, b) => (b.endDate > a.endDate ? b : a));
      if (running.some((p) => p.startDate.getTime() === today.getTime())) throw new BillingError("The current plan started today. Choose After Current Expiry, or cancel that plan first.", "renewalOption");
      if (running.some((p) => p.freezes.length)) throw new BillingError("The current plan is paused. Unfreeze it first.", "renewalOption");
      carry = { id: last.id, days: istDayDiff(today, last.endDate) + 1, endDate: last.endDate };
      await tx.membership.updateMany({ where: { id: { in: running.map((p) => p.id) }, gymId: gym.id }, data: { endDate: istAddDays(today, -1) } });
    }
  }

  // Calendar arithmetic on the IST calendar (not the server's timezone).
  const isDayPass = plan.durationUnit === "DAYS" || (!plan.durationMonths && Boolean(plan.durationDays));
  const planEnd = istPlanEnd(startDate, isDayPass ? { days: plan.durationDays! } : { months: plan.durationMonths ?? 1 });
  const endDate = carry ? istAddDays(planEnd, carry.days) : planEnd;

  const fee = round2(plan.fee);
  const admissionFee = round2(Math.max(0, input.admissionFee));
  const discount = round2(input.discount);
  if (!Number.isFinite(discount) || discount < 0) throw new BillingError("Discount cannot be negative.", "discount");
  if (discount > fee + admissionFee) throw new BillingError(`Discount cannot exceed ${formatINR(fee + admissionFee)}.`, "discount");

  // Front-Desk Discount Cap enforcement:
  // Managers, Chain Owners, and Super Admins remain unrestricted.
  // Front Desk discounts above the configured cap are rejected server-side.
  if (actor.role === "FRONT_DESK" && discount > 0) {
    const maxSetting = await getGymSetting(gym.id, "maxFrontDeskDiscountPercent", tx);
    if (maxSetting !== null && maxSetting !== "") {
      const maxCap = Number.parseFloat(maxSetting);
      if (Number.isFinite(maxCap) && maxCap >= 0) {
        const baseAmount = fee + admissionFee;
        const discountPercent = baseAmount > 0 ? (discount / baseAmount) * 100 : 0;
        if (discountPercent > maxCap + 1e-4) {
          throw new BillingError(
            `Front Desk discount cannot exceed ${maxCap}% (requested ${round2(discountPercent)}%). Manager authorization required.`,
            "discount"
          );
        }
      }
    }
  }

  const membership = await tx.membership.create({
    data: {
      gymId: gym.id,
      memberId: input.memberId,
      planId: plan.id,
      startDate,
      endDate,
      fee,
      admissionFee,
      discount,
      carriedDays: carry?.days ?? 0,
      idempotencyKey: input.idempotencyKey,
    },
    select: { id: true },
  });

  await writeAudit(tx, {
    gymId: gym.id,
    action: input.action,
    actor,
    memberId: input.memberId,
    entity: "Membership",
    entityId: membership.id,
    before: current ? { previousMembershipId: current.id, previousEndDate: current.endDate } : null,
    after: {
      planId: plan.id,
      planName: plan.name,
      startOption: input.start.kind,
      startDate,
      endDate,
      carriedDays: carry?.days ?? 0,
      carriedFrom: carry ? { membershipId: carry.id, endDate: carry.endDate } : null,
      fee,
      admissionFee,
      discount,
      totalDue: round2(fee + admissionFee - discount),
    },
  });
  if (discount > 0) {
    await writeAudit(tx, {
      gymId: gym.id,
      action: "DISCOUNT_GRANTED",
      actor,
      memberId: input.memberId,
      entity: "Membership",
      entityId: membership.id,
      after: { discount, fee, admissionFee, percentOfDue: round2((discount / Math.max(fee + admissionFee, 0.01)) * 100) },
    });
  }
  if (input.start.kind === "custom") {
    await writeAudit(tx, {
      gymId: gym.id,
      action: "MEMBERSHIP_CUSTOM_START",
      actor,
      memberId: input.memberId,
      entity: "Membership",
      entityId: membership.id,
      after: { startDate, endDate, today },
    });
  }

  let paid: CollectedPayment | null = null;
  if (input.payment && input.payment.amount > 0) {
    paid = await collectPayment(tx, gym, actor, { membershipId: membership.id }, {
      ...input.payment,
      date: today,
      idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}-pay` : null,
    });
  }

  return {
    membershipId: membership.id,
    memberId: input.memberId,
    paymentId: paid?.paymentId ?? null,
    replayed: false,
    receipt: paid?.receipt ?? null,
  };
}

// ─── Void ───────────────────────────────────────────────────

/** Marks a payment reversed (never deletes it) and audits before/after. */
export async function voidPayment(
  tx: Tx,
  gymId: string,
  actor: AuditActor,
  paymentId: string,
  reason: string,
): Promise<{ memberId: string; amount: number }> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Payment" WHERE "id" = ${paymentId} AND "gymId" = ${gymId} FOR UPDATE`;
  if (locked.length === 0) throw new BillingError("Payment not found.");
  const before = await tx.payment.findUniqueOrThrow({
    where: { id: paymentId },
    select: { id: true, memberId: true, amount: true, mode: true, date: true, referenceNumber: true, isReversed: true },
  });
  if (before.isReversed) throw new BillingError("This payment is already cancelled.");

  await tx.payment.update({
    where: { id: paymentId },
    // Clearing utrKey lets the same UTR be recorded again correctly.
    data: { isReversed: true, reversalReason: reason, utrKey: null },
  });
  await writeAudit(tx, {
    gymId,
    action: "PAYMENT_VOIDED",
    actor,
    memberId: before.memberId,
    entity: "Payment",
    entityId: paymentId,
    before,
    after: { isReversed: true, reversalReason: reason },
  });
  return { memberId: before.memberId, amount: before.amount };
}

// ─── Cancel a membership ────────────────────────────────────

/**
 * Removes a plan booked by mistake, so it stops showing as dues or active time. Only possible
 * while no money is held against it: live payments must be cancelled first. The audit log keeps
 * the full record.
 */
export async function cancelMembership(
  tx: Tx,
  gymId: string,
  actor: AuditActor,
  membershipId: string,
  reason: string,
): Promise<{ memberId: string }> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Membership" WHERE "id" = ${membershipId} AND "gymId" = ${gymId} FOR UPDATE`;
  if (locked.length === 0) throw new BillingError("Membership not found.");
  const before = await tx.membership.findUniqueOrThrow({
    where: { id: membershipId },
    include: { plan: { select: { name: true } }, allocations: { select: { amount: true, payment: { select: { isReversed: true } } } }, freezes: true },
  });
  if (before.allocations.some((a) => !a.payment.isReversed)) {
    throw new BillingError("Money is recorded against this plan. Cancel those payments first, then cancel the plan.");
  }
  await tx.paymentAllocation.deleteMany({ where: { membershipId } });
  await tx.membershipFreeze.deleteMany({ where: { membershipId, gymId } });
  await tx.paymentClaim.updateMany({ where: { membershipId, gymId, status: "PENDING" }, data: { status: "REJECTED", reviewedAt: new Date() } });
  await tx.membership.delete({ where: { id: membershipId } });
  // A plan that absorbed unused days hands them back to the plan they came from.
  if (before.carriedDays > 0) {
    const source = await tx.membership.findFirst({ where: { gymId, memberId: before.memberId, endDate: istAddDays(before.startDate, -1) }, orderBy: { startDate: "desc" }, select: { id: true, endDate: true } });
    if (source) await tx.membership.update({ where: { id: source.id }, data: { endDate: istAddDays(source.endDate, before.carriedDays) } });
  }
  await writeAudit(tx, {
    gymId,
    action: "MEMBERSHIP_CANCELLED",
    actor,
    memberId: before.memberId,
    entity: "Membership",
    entityId: membershipId,
    before: { planName: before.plan?.name, startDate: before.startDate, endDate: before.endDate, fee: before.fee, admissionFee: before.admissionFee, discount: before.discount, freezes: before.freezes.length },
    after: { cancelled: true, reason },
  });
  return { memberId: before.memberId };
}

// ─── Error mapping ──────────────────────────────────────────

/** Which unique constraint a P2002 violated, by column. */
export function uniqueViolationOn(err: unknown, column: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  const target = err.meta?.target;
  return Array.isArray(target) ? target.includes(column) : typeof target === "string" && target.includes(column);
}

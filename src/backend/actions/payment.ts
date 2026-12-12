"use server";
import { log } from "@/backend/logger";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";

import { prisma } from "@/backend/prisma";
import { AuthorizationError, requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { getAppBaseUrl, publicReceiptUrl } from "@/backend/receipt-link";
import { sendPaymentReceiptWhatsApp } from "@/backend/whatsapp";
import { logTransactionalNotification } from "@/backend/notifications";
import { syncMemberAccessSafely } from "@/backend/devices";
import { PAYMENT_MODES, type PaymentModeValue } from "@/shared/payments";
import { IDEMPOTENCY_KEY_RE } from "@/shared/idempotency";
import { istToday, parseIstDay } from "@/shared/ist-date";
import {
  BillingError,
  collectPayment,
  uniqueViolationOn,
  cancelMembership as cancelMembershipTx, voidPayment as voidPaymentTx,
  type CollectedPayment,
} from "@/backend/billing";

export interface RecordPaymentState {
  error?: string;
  fieldErrors?: Partial<Record<"amount" | "splitCashAmount" | "splitUpiAmount" | "referenceNumber" | "date", string>>;
}

const optionalNumber = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? Number(v) : NaN));

const schema = z
  .object({
    // Exactly one target: a membership (fees/dues) or a PT package.
    membershipId: z.string().min(1).max(64).optional(),
    ptPackageId: z.string().uuid().optional(),
    mode: z.enum(PAYMENT_MODES),
    isSplitPayment: z.preprocess((v) => v === "true" || v === "on", z.boolean()),
    amount: optionalNumber,
    splitCashAmount: optionalNumber,
    splitUpiAmount: optionalNumber,
    referenceNumber: z.string().trim().max(40).optional().default(""),
    notes: z.string().trim().max(500).optional().default(""),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date."),
    claimId: z.string().uuid().optional(),
    idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).optional(),
  })
  .refine((d) => Boolean(d.membershipId) !== Boolean(d.ptPackageId), "Select a membership or PT package to collect for.");

function str(formData: FormData, key: string): string | undefined {
  const v = formData.get(key);
  return typeof v === "string" ? v : undefined;
}

const PAYMENT_PATHS = ["/members", "/unpaid", "/partially-paid", "/payments", "/receipts", "/reports", "/trainers", "/reports/trainers", "/"];

function revalidatePayments(memberId: string) {
  revalidatePath(`/members/${memberId}`);
  for (const path of PAYMENT_PATHS) revalidatePath(path);
}

/** WhatsApp the receipt after the response is sent; a messaging failure never affects the payment. */
async function queueReceipt(gym: { id: string; name: string }, result: CollectedPayment, amount: number) {
  const receipt = result.receipt;
  if (!receipt) return;
  let receiptUrl: string;
  try {
    receiptUrl = publicReceiptUrl(await getAppBaseUrl(), result.paymentId);
  } catch (err) {
    log.error("actions.payment", "Receipt link unavailable; skipping WhatsApp receipt", err);
    return;
  }
  after(async () => {
    try {
      const sent = await sendPaymentReceiptWhatsApp(receipt.phone, receipt.name, amount, receiptUrl, receipt.planName, {
        gymName: gym.name,
      });
      await logTransactionalNotification({
        gymId: gym.id,
        memberId: result.memberId,
        type: "RECEIPT",
        paymentId: result.paymentId,
        membershipId: receipt.membershipId ?? undefined,
        result: sent,
      });
    } catch (err) {
      log.error("actions.payment", `WhatsApp receipt dispatch failed for payment ${result.paymentId}`, err);
    }
  });
}

export async function recordPayment(_prev: RecordPaymentState, formData: FormData): Promise<RecordPaymentState> {
  const session = await requireCapability("desk.operate");
  const gym = await getCurrentGym();

  const parsed = schema.safeParse({
    membershipId: str(formData, "membershipId") || undefined,
    ptPackageId: str(formData, "ptPackageId") || undefined,
    mode: str(formData, "mode"),
    isSplitPayment: str(formData, "isSplitPayment") ?? "false",
    amount: str(formData, "amount"),
    splitCashAmount: str(formData, "splitCashAmount"),
    splitUpiAmount: str(formData, "splitUpiAmount"),
    referenceNumber: str(formData, "referenceNumber"),
    notes: str(formData, "notes"),
    date: str(formData, "date"),
    claimId: str(formData, "claimId") || undefined,
    idempotencyKey: str(formData, "idempotencyKey") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid payment details." };
  }
  const input = parsed.data;

  // A split collection always has a UPI leg, so it is recorded as UPI (QR).
  const mode: PaymentModeValue = input.isSplitPayment ? "UPI_QR" : input.mode;
  const amount = input.isSplitPayment ? input.splitCashAmount + input.splitUpiAmount : input.amount;

  if (input.isSplitPayment) {
    const fieldErrors: RecordPaymentState["fieldErrors"] = {};
    if (!(input.splitCashAmount > 0)) fieldErrors.splitCashAmount = "Enter the cash portion (> ₹0).";
    if (!(input.splitUpiAmount > 0)) fieldErrors.splitUpiAmount = "Enter the UPI portion (> ₹0).";
    if (Object.keys(fieldErrors).length) return { error: "Fix the split amounts.", fieldErrors };
  } else if (!(amount > 0)) {
    return { error: "Invalid amount.", fieldErrors: { amount: "Enter an amount greater than ₹0." } };
  }

  // Payment date is an IST calendar day; never in the future.
  const date = parseIstDay(input.date);
  if (!date || date.getTime() > istToday().getTime()) {
    return { error: "Payment date cannot be in the future.", fieldErrors: { date: "Invalid date." } };
  }

  const target = input.ptPackageId ? { ptPackageId: input.ptPackageId } : { membershipId: input.membershipId! };
  let result: CollectedPayment;
  try {
    result = await prisma.$transaction((tx) =>
      collectPayment(tx, gym, { userId: session.userId, role: session.role }, target, {
        amount,
        mode,
        isSplitPayment: input.isSplitPayment,
        splitCashAmount: input.isSplitPayment ? input.splitCashAmount : null,
        splitUpiAmount: input.isSplitPayment ? input.splitUpiAmount : null,
        referenceNumber: input.referenceNumber,
        notes: input.notes,
        date,
        idempotencyKey: input.idempotencyKey ?? null,
        claimId: input.claimId ?? null,
      }),
    );
  } catch (err) {
    if (err instanceof BillingError) {
      const field = err.field as keyof NonNullable<RecordPaymentState["fieldErrors"]> | undefined;
      return { error: err.message, ...(field ? { fieldErrors: { [field]: err.message } } : {}) };
    }
    if (uniqueViolationOn(err, "utrKey")) {
      const msg = "This UTR / reference is already recorded against another payment.";
      return { error: msg, fieldErrors: { referenceNumber: msg } };
    }
    if (input.idempotencyKey && uniqueViolationOn(err, "idempotencyKey")) {
      // A concurrent duplicate submit won the race: show the payment it created.
      const existing = await prisma.payment.findUnique({
        where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: input.idempotencyKey } },
        select: { id: true },
      });
      if (existing) redirect(`/receipts/${existing.id}?recorded=1`);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      log.error("actions.payment", "Prisma error while saving payment", err);
      return { error: "Could not save the payment. Please try again." };
    }
    throw err;
  }

  if (!result.replayed) {
    revalidatePayments(result.memberId);
    // Clearing membership dues can unlock the member at the turnstile.
    if (!result.receipt?.ptPackageId) after(() => syncMemberAccessSafely(result.memberId));
    await queueReceipt(gym, result, amount);
  }

  redirect(`/receipts/${result.paymentId}?recorded=1`);
}

// ─── Void (cancel) a payment ────────────────────────────────

export interface VoidPaymentState {
  ok?: boolean;
  error?: string;
}

const voidSchema = z.strictObject({
  paymentId: z.string().uuid(),
  reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(300),
});

/**
 * Managers only (finance.view). The payment is kept and marked CANCELLED with
 * an audit trail; balances, reports and gate access recompute automatically.
 */
export async function voidPayment(_prev: VoidPaymentState, formData: FormData): Promise<VoidPaymentState> {
  let ctx;
  try {
    ctx = await requireCapability("finance.view");
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    throw err;
  }
  const gym = await getCurrentGym();
  const parsed = voidSchema.safeParse({ paymentId: str(formData, "paymentId"), reason: str(formData, "reason") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid request." };

  let memberId: string;
  try {
    ({ memberId } = await prisma.$transaction((tx) =>
      voidPaymentTx(tx, gym.id, { userId: ctx.userId, role: ctx.role }, parsed.data.paymentId, parsed.data.reason),
    ));
  } catch (err) {
    if (err instanceof BillingError) return { error: err.message };
    throw err;
  }

  revalidatePayments(memberId);
  revalidatePath(`/receipts/${parsed.data.paymentId}`);
  after(() => syncMemberAccessSafely(memberId));
  return { ok: true };
}

const cancelPlanSchema = z.strictObject({
  membershipId: z.string().uuid(),
  reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(300),
});

/** Managers only: removes a membership booked by mistake (no money may be held against it). */
export async function cancelMembershipPlan(_prev: VoidPaymentState, formData: FormData): Promise<VoidPaymentState> {
  let ctx;
  try {
    ctx = await requireCapability("finance.view");
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    throw err;
  }
  const gym = await getCurrentGym();
  const parsed = cancelPlanSchema.safeParse({ membershipId: str(formData, "membershipId"), reason: str(formData, "reason") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid request." };

  let memberId: string;
  try {
    ({ memberId } = await prisma.$transaction((tx) =>
      cancelMembershipTx(tx, gym.id, { userId: ctx.userId, role: ctx.role }, parsed.data.membershipId, parsed.data.reason),
    ));
  } catch (err) {
    if (err instanceof BillingError) return { error: err.message };
    throw err;
  }

  revalidatePayments(memberId);
  after(() => syncMemberAccessSafely(memberId, { force: true }));
  return { ok: true };
}

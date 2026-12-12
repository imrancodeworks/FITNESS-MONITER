"use server";
import { log } from "@/backend/logger";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";

import { prisma } from "@/backend/prisma";
import { syncMemberAccessSafely } from "@/backend/devices";
import { AuthorizationError, requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { modeFromLegacyMethod } from "@/shared/payments";
import { IDEMPOTENCY_KEY_RE } from "@/shared/idempotency";
import { parseIstDay } from "@/shared/ist-date";
import { BillingError, createMembershipWithPayment, uniqueViolationOn, type StartOption } from "@/backend/billing";

export interface MembershipFormState {
  error?: string;
  field?: string;
}

const moneyField = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? Number(v) : 0))
  .refine((n) => Number.isFinite(n) && n >= 0, "Amounts cannot be negative.");

const renewSchema = z.strictObject({
  memberId: z.string().min(1).max(64),
  planId: z.string().min(1, "Select a plan.").max(64),
  renewalOption: z.enum(["immediate", "after-current", "custom"]).catch("immediate"),
  customStartDate: z.string().optional(),
  discount: moneyField,
  amountPaid: moneyField,
  paymentMethod: z.string().max(20).optional(),
  idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).optional(),
  /** Renewal paid by a member's tap-to-pay UPI claim: recorded as UPI with the claim's UTR. */
  claimId: z.string().uuid().optional(),
});

function str(fd: FormData, key: string): string | undefined {
  const v = fd.get(key);
  return typeof v === "string" ? v : undefined;
}

/**
 * Renewal. The browser sends only the member, plan, start option, discount
 * and amount collected now; fee, expiry, GST split and balance are computed
 * on the server inside one transaction (membership + payment + audit).
 */
export async function renewMembership(_prev: MembershipFormState, formData: FormData): Promise<MembershipFormState> {
  let session;
  try {
    session = await requireCapability("desk.operate");
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    throw err;
  }
  const gym = await getCurrentGym();

  const parsed = renewSchema.safeParse({
    memberId: str(formData, "memberId"),
    planId: str(formData, "planId"),
    renewalOption: str(formData, "renewalOption"),
    customStartDate: str(formData, "customStartDate"),
    discount: str(formData, "discount"),
    amountPaid: str(formData, "amountPaid"),
    paymentMethod: str(formData, "paymentMethod"),
    idempotencyKey: str(formData, "idempotencyKey") || undefined,
    claimId: str(formData, "claimId") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid renewal details." };
  const d = parsed.data;

  let start: StartOption;
  if (d.renewalOption === "custom") {
    const date = parseIstDay(d.customStartDate);
    if (!date) return { error: "Pick a valid custom start date.", field: "customStartDate" };
    start = { kind: "custom", date };
  } else {
    start = { kind: d.renewalOption };
  }

  let result;
  try {
    result = await prisma.$transaction((tx) =>
      createMembershipWithPayment(tx, gym, { userId: session.userId, role: session.role }, {
        memberId: d.memberId,
        planId: d.planId,
        start,
        discount: d.discount,
        admissionFee: 0, // admission fee is charged on registration only
        idempotencyKey: d.idempotencyKey ?? null,
        action: "MEMBERSHIP_RENEWED",
        payment:
          d.amountPaid > 0
            ? {
                amount: d.amountPaid,
                mode: d.claimId ? "UPI_QR" : modeFromLegacyMethod(d.paymentMethod),
                isSplitPayment: false,
                splitCashAmount: null,
                splitUpiAmount: null,
                referenceNumber: "",
                notes: "",
                claimId: d.claimId ?? null,
              }
            : null,
      }),
    );
  } catch (err) {
    if (err instanceof BillingError) return { error: err.message, field: err.field };
    if (d.idempotencyKey && uniqueViolationOn(err, "idempotencyKey")) {
      // Double-click / retry raced the first submit: it already succeeded.
      redirect(`/members/${d.memberId}`);
    }
    log.error("actions.membership", "renewMembership failed", err);
    return { error: "Could not save the renewal. Please try again." };
  }

  if (!result.replayed) {
    revalidatePath(`/members/${result.memberId}`);
    for (const path of ["/members", "/unpaid", "/partially-paid", "/expiring-soon", "/payments", "/receipts", "/"]) revalidatePath(path);
    // New/renewed membership may grant or revoke gate access.
    after(() => syncMemberAccessSafely(result.memberId, { force: true }));
  }
  redirect(`/members/${result.memberId}?done=renewed`);
}

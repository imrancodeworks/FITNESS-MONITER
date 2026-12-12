"use server";
import { log } from "@/backend/logger";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { prisma } from "@/backend/prisma";
import { resolvePayTarget } from "@/backend/pay";
import { verifyPayToken } from "@/backend/receipt-link";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { writeAudit } from "@/backend/audit";

export interface PaymentClaimState {
  ok?: boolean;
  error?: string;
}

const MAX_PENDING_PER_MEMBER = 3;

/**
 * Public action used by the tap-to-pay page: a member reports the 12-digit
 * UTR of a UPI payment. Nothing is credited automatically — staff verify the
 * UTR against the bank/UPI statement and record the payment.
 */
export async function submitPaymentClaim(_prev: PaymentClaimState, formData: FormData): Promise<PaymentClaimState> {
  const token = formData.get("token");
  const utrRaw = formData.get("utr");
  if (typeof token !== "string" || typeof utrRaw !== "string") return { error: "Invalid request." };

  const utr = utrRaw.replace(/\s+/g, "");
  if (!/^\d{12}$/.test(utr)) return { error: "UTR / UPI reference must be exactly 12 digits." };

  let membershipId: string | null;
  try {
    membershipId = verifyPayToken(token);
  } catch {
    return { error: "Payment links are temporarily unavailable." };
  }
  if (!membershipId) return { error: "This payment link is invalid." };

  const target = await resolvePayTarget(membershipId);
  if (!target) return { error: "This payment link is no longer valid." };
  if (target.kind === "SETTLED") return { error: "Nothing is due on this membership." };

  const pending = await prisma.paymentClaim.count({
    where: { gymId: target.gym.id, memberId: target.member.id, status: "PENDING" },
  });
  if (pending >= MAX_PENDING_PER_MEMBER) {
    return { error: "You already have UTRs awaiting verification. The front desk will confirm shortly." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const claim = await tx.paymentClaim.create({
        data: {
          gymId: target.gym.id,
          memberId: target.member.id,
          membershipId: target.membership.id,
          amount: target.amount,
          utr,
        },
        select: { id: true },
      });
      await writeAudit(tx, {
        gymId: target.gym.id,
        action: "PAYMENT_CLAIM_SUBMITTED",
        memberId: target.member.id,
        entity: "PaymentClaim",
        entityId: claim.id,
        after: { utr, amount: target.amount, kind: target.kind, membershipId: target.membership.id },
      });
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "This UTR has already been submitted." };
    }
    log.error("actions.pay-claim", "submitPaymentClaim failed", err);
    return { error: "Could not submit right now. Please try again." };
  }

  revalidatePath("/payments");
  return { ok: true };
}

/** Staff: reject a member-submitted UTR that could not be matched. */
export async function rejectPaymentClaim(claimId: string): Promise<void> {
  const ctx = await requireCapability("desk.operate");
  if (typeof claimId !== "string" || !/^[0-9a-f-]{36}$/i.test(claimId)) return;
  const gym = await getCurrentGym();
  await prisma.$transaction(async (tx) => {
    const res = await tx.paymentClaim.updateMany({
      where: { id: claimId, gymId: gym.id, status: "PENDING" },
      data: { status: "REJECTED", reviewedAt: new Date() },
    });
    if (res.count) {
      await writeAudit(tx, {
        gymId: gym.id,
        action: "PAYMENT_CLAIM_REJECTED",
        actor: { userId: ctx.userId, role: ctx.role },
        entity: "PaymentClaim",
        entityId: claimId,
        after: { status: "REJECTED" },
      });
    }
  });
  revalidatePath("/payments");
}

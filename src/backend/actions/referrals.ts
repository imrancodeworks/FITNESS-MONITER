"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/backend/prisma";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGymId } from "@/backend/gym";
import { writeAudit } from "@/backend/audit";
import { assertFeatureForAction } from "@/backend/feature-flags";

export interface ReferralActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Manager-only action to mark a referral reward as credited.
 * Audited and scoped strictly by the caller's active gym session.
 */
export async function markReferralRewardCreditedAction(
  memberId: string,
  note?: string
): Promise<ReferralActionResult> {
  const ctx = await requireCapability("finance.view");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "referral_program");

  if (!memberId) {
    return { ok: false, error: "Member ID is required." };
  }

  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId },
    select: { id: true, fullName: true, referralRewardStatus: true },
  });

  if (!member) {
    return { ok: false, error: "Member not found." };
  }
  if (member.referralRewardStatus === "CREDITED") {
    return { ok: false, error: "Referral reward has already been credited." };
  }
  if (member.referralRewardStatus !== "PENDING") {
    return { ok: false, error: "Member has no pending referral reward." };
  }

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.member.updateMany({
      where: { id: memberId, gymId, referralRewardStatus: "PENDING" },
      data: {
        referralRewardStatus: "CREDITED",
        referralRewardNote: note?.trim() || "Referral reward credited by manager",
      },
    });
    if (res.count !== 1) return false;

    await writeAudit(tx, {
      gymId,
      action: "MEM_REFERRAL_REWARD_CREDITED",
      actor: { userId: ctx.userId, role: ctx.role },
      memberId: member.id,
      entity: "Member",
      entityId: member.id,
      before: { referralRewardStatus: member.referralRewardStatus },
      after: {
        referralRewardStatus: "CREDITED",
        referralRewardNote: note?.trim() || "Referral reward credited by manager",
      },
    });
    return true;
  });

  if (!updated) {
    return { ok: false, error: "Referral reward has already been credited." };
  }

  revalidatePath(`/members/${memberId}`);
  revalidatePath("/members");
  return { ok: true };
}

/**
 * Returns referral statistics and list of referred members for a given member.
 */
export async function getMemberReferrals(memberId: string) {
  await requireCapability("desk.operate");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "referral_program");

  const [referredBy, referrals] = await Promise.all([
    prisma.member.findFirst({
      where: { id: memberId, gymId },
      select: {
        referredByMember: {
          select: { id: true, fullName: true, memberId: true },
        },
        referralRewardStatus: true,
        referralRewardNote: true,
      },
    }),
    prisma.member.findMany({
      where: { referredByMemberId: memberId, gymId },
      select: {
        id: true,
        fullName: true,
        memberId: true,
        createdAt: true,
        referralRewardStatus: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return {
    referredBy: referredBy?.referredByMember ?? null,
    referralRewardStatus: referredBy?.referralRewardStatus ?? "NONE",
    referralRewardNote: referredBy?.referralRewardNote ?? null,
    referrals,
    referralCount: referrals.length,
  };
}

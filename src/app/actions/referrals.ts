"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireCapability } from "@/lib/auth-guard";
import { getCurrentGymId } from "@/lib/gym";
import { writeAudit } from "@/lib/audit";
import { assertFeatureForAction } from "@/lib/feature-flags";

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

  await prisma.$transaction(async (tx) => {
    await tx.member.update({
      where: { id: memberId },
      data: {
        referralRewardStatus: "CREDITED",
        referralRewardNote: note?.trim() || "Referral reward credited by manager",
      },
    });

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
  });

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

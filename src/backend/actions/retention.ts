"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/backend/prisma";
import { getCurrentGym } from "@/backend/gym";
import { requireCapability } from "@/backend/auth-guard";
import { assertFeatureForAction } from "@/backend/feature-flags";
import { writeAudit } from "@/backend/audit";

const followUpSchema = z.strictObject({
  memberId: z.string().uuid("Invalid member ID"),
  type: z.enum(["ABSENCE", "WINBACK_30", "WINBACK_60", "WINBACK_90", "GOOGLE_REVIEW"]),
  channel: z.enum(["WHATSAPP", "PHONE_CALL", "IN_PERSON"]).default("WHATSAPP"),
  notes: z.string().max(500, "Notes cannot exceed 500 characters").optional().nullable(),
  outcome: z
    .enum(["PROMISED_TO_RETURN", "RENEWED", "NOT_INTERESTED", "NO_ANSWER", "CALL_BACK_LATER"])
    .optional()
    .nullable(),
});

export type LogFollowUpState = {
  success?: boolean;
  error?: string;
};

export async function logRetentionFollowUpAction(
  _prev: LogFollowUpState,
  formData: FormData
): Promise<LogFollowUpState> {
  const ctx = await requireCapability("desk.operate");
  const gym = await getCurrentGym();

  await assertFeatureForAction(gym.id, "retention_radar");

  const raw = {
    memberId: formData.get("memberId"),
    type: formData.get("type"),
    channel: formData.get("channel") || "WHATSAPP",
    notes: formData.get("notes") || null,
    outcome: formData.get("outcome") || null,
  };

  const parsed = followUpSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const { memberId, type, channel, notes, outcome } = parsed.data;

  // Strict tenant check: verify member belongs to this gym
  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId: gym.id },
    select: { id: true, fullName: true, memberId: true },
  });

  if (!member) {
    return { error: "Member not found" };
  }

  await prisma.$transaction(async (tx) => {
    const followUp = await tx.retentionFollowUp.create({
      data: {
        gymId: gym.id,
        memberId: member.id,
        userId: ctx.userId,
        type,
        channel,
        notes: notes?.trim() || null,
        outcome: outcome || null,
      },
    });

    await writeAudit(tx, {
      gymId: gym.id,
      action: "RETENTION_FOLLOW_UP_LOGGED",
      actor: { userId: ctx.userId, role: ctx.role },
      memberId: member.id,
      entity: "RetentionFollowUp",
      entityId: followUp.id,
      after: {
        type,
        channel,
        notes: notes?.trim() || null,
        outcome: outcome || null,
        memberName: member.fullName,
      },
    });
  });

  revalidatePath("/retention");
  revalidatePath("/");
  return { success: true };
}

/**
 * 1-click action to record that a Google Review request has been sent to this member.
 */
export async function markGoogleReviewAskedAction(memberId: string): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requireCapability("desk.operate");
  const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "referral_program");

  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId: gym.id },
    select: { id: true, fullName: true },
  });

  if (!member) {
    return { ok: false, error: "Member not found" };
  }

  const asked = await prisma.$transaction(async (tx) => {
    // Serialise asks for this member: two taps at once would both read "not asked yet" and both insert.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`google-review:${gym.id}:${member.id}`}, 0)) IS NULL AS locked`;
    const existing = await tx.retentionFollowUp.findFirst({
      where: { gymId: gym.id, memberId: member.id, type: "GOOGLE_REVIEW" },
      select: { id: true },
    });
    if (existing) return false;

    const followUp = await tx.retentionFollowUp.create({
      data: {
        gymId: gym.id,
        memberId: member.id,
        userId: ctx.userId,
        type: "GOOGLE_REVIEW",
        channel: "WHATSAPP",
        notes: "Requested Google review via WhatsApp",
      },
    });

    await writeAudit(tx, {
      gymId: gym.id,
      action: "RETENTION_FOLLOW_UP_LOGGED",
      actor: { userId: ctx.userId, role: ctx.role },
      memberId: member.id,
      entity: "RetentionFollowUp",
      entityId: followUp.id,
      after: {
        type: "GOOGLE_REVIEW",
        channel: "WHATSAPP",
        memberName: member.fullName,
      },
    });
    return true;
  });

  if (!asked) {
    return { ok: false, error: "Google review has already been requested from this member." };
  }

  revalidatePath("/retention");
  return { ok: true };
}

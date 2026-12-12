"use server";

import { publicErrorMessage } from "@/backend/safe-error";
import { requireCapability } from "@/backend/auth-guard";
import { freezeMembership, unfreezeMembership } from "@/backend/membership-freeze";
import { revalidatePath } from "next/cache";

export interface FreezeActionState {
  success?: boolean;
  error?: string;
  freezeDays?: number;
}

export async function freezeMembershipAction(
  prevState: FreezeActionState | null,
  formData: FormData
): Promise<FreezeActionState> {
  try {
    const ctx = await requireCapability("finance.view");
    const membershipId = String(formData.get("membershipId") || "").trim();
    const startDate = String(formData.get("startDate") || "").trim();
    const endDate = String(formData.get("endDate") || "").trim();
    const reason = String(formData.get("reason") || "").trim() || null;
    const idempotencyKey = String(formData.get("idempotencyKey") || "").trim() || `freeze_${membershipId}_${startDate}_${Date.now()}`;
    const memberId = String(formData.get("memberId") || "").trim();

    if (!membershipId || !startDate || !endDate) {
      return { error: "Membership ID, start date, and end date are required." };
    }

    const result = await freezeMembership(ctx.activeGymId, ctx.userId, ctx, {
      membershipId,
      startDate,
      endDate,
      reason,
      idempotencyKey,
    });

    if (memberId) {
      revalidatePath(`/members/${memberId}`);
    }
    revalidatePath("/members");
    revalidatePath("/attendance");

    return { success: true, freezeDays: result.freezeDays };
  } catch (err) {
    return { error: publicErrorMessage(err, "Failed to freeze membership.") };
  }
}

export async function unfreezeMembershipAction(
  prevState: FreezeActionState | null,
  formData: FormData
): Promise<FreezeActionState> {
  try {
    const ctx = await requireCapability("finance.view");
    const freezeId = String(formData.get("freezeId") || "").trim();
    const memberId = String(formData.get("memberId") || "").trim();

    if (!freezeId) {
      return { error: "Freeze ID is required." };
    }

    await unfreezeMembership(ctx.activeGymId, freezeId, ctx.userId, ctx);

    if (memberId) {
      revalidatePath(`/members/${memberId}`);
    }
    revalidatePath("/members");
    revalidatePath("/attendance");

    return { success: true };
  } catch (err) {
    return { error: publicErrorMessage(err, "Failed to unfreeze membership.") };
  }
}

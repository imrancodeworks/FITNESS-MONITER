"use server";

import { publicErrorMessage } from "@/backend/safe-error";
import { revalidatePath } from "next/cache";
import { getCurrentGym } from "@/backend/gym";
import { requireCapability } from "@/backend/auth-guard";
import { assertFeatureForAction } from "@/backend/feature-flags";
import { recordCashDrawerClose, type RecordCashCloseResult } from "@/backend/cash-close";

export interface CashCloseState {
  success?: boolean;
  error?: string;
  closeId?: string;
  closedAt?: string;
  duplicate?: boolean;
}

export async function submitCashCloseAction(
  _prev: CashCloseState,
  formData: FormData
): Promise<CashCloseState> {
  const ctx = await requireCapability("desk.operate");
  const gym = await getCurrentGym();

  await assertFeatureForAction(gym.id, "cash_drawer_close");

  const rawCounted = formData.get("countedCash");
  const countedCash = Number.parseFloat(String(rawCounted ?? ""));
  const notes = (formData.get("notes") as string) || null;
  const idempotencyKey = (formData.get("idempotencyKey") as string) || "";

  if (isNaN(countedCash) || countedCash < 0) {
    return { error: "Please enter a valid non-negative counted cash amount." };
  }

  if (!idempotencyKey || idempotencyKey.length < 8) {
    return { error: "Missing or invalid idempotency key. Please refresh the page and try again." };
  }

  try {
    const result: RecordCashCloseResult = await recordCashDrawerClose(
      gym.id,
      ctx.userId,
      ctx.role,
      {
        countedCash,
        notes,
        idempotencyKey,
      }
    );

    revalidatePath("/cash-close");
    revalidatePath("/reports");

    return {
      success: true,
      closeId: result.closeId,
      closedAt: result.closedAt.toISOString(),
      duplicate: result.duplicate,
    };
  } catch (err: unknown) {
    return { error: publicErrorMessage(err, "Failed to record shift cash close.") };
  }
}

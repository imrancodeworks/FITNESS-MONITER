import { Prisma, type NotificationType } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import type { SendResult } from "@/backend/whatsapp";
import { istDateKey } from "@/shared/time";

/** Alerts subject to the "max one automated alert per member per 24h" rule. */
export const AUTOMATED_TYPES: NotificationType[] = ["EXPIRY_WARNING", "EXPIRED", "NUDGE"];

const DAY_MS = 24 * 60 * 60 * 1000;

// Re-exported for existing callers.
export { istDateKey, istDayDiff } from "@/shared/time";

export type AutomatedOutcome = "sent" | "skipped_unconfigured" | "failed" | "rate_limited" | "duplicate";

/**
 * Sends one automated alert with spam protection:
 *  1. Skips if the member got any automated alert (sent or in-flight) in the last 24h.
 *  2. Claims a per-member-per-IST-day key (unique index) so concurrent cron
 *     runs cannot double-send.
 *  3. Records the outcome; failed sends release the claim so a later run may retry.
 */
export async function sendAutomatedNotification(args: {
  gymId: string;
  memberId: string;
  membershipId?: string;
  type: NotificationType;
  now: Date;
  send: () => Promise<SendResult>;
}): Promise<AutomatedOutcome> {
  const { gymId, memberId, membershipId, type, now, send } = args;

  const recent = await prisma.notificationLog.findFirst({
    where: {
      memberId,
      type: { in: AUTOMATED_TYPES },
      status: { in: ["SENT", "PENDING"] },
      sentAt: { gte: new Date(now.getTime() - DAY_MS) },
    },
    select: { id: true },
  });
  if (recent) return "rate_limited";

  let logId: string;
  try {
    const claim = await prisma.notificationLog.create({
      data: {
        gymId,
        memberId,
        membershipId: membershipId ?? null,
        type,
        channel: "WHATSAPP",
        status: "PENDING",
        dedupeKey: `AUTO:${memberId}:${istDateKey(now)}`,
        sentAt: now,
      },
      select: { id: true },
    });
    logId = claim.id;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "duplicate";
    throw err;
  }

  let result: SendResult;
  try {
    result = await send();
  } catch (err) {
    result = { ok: false, status: "FAILED", simulated: false, provider: "console", error: err instanceof Error ? err.message : String(err) };
  }
  await prisma.notificationLog.update({
    where: { id: logId },
    data: {
      // Honest status: SENT only when a real provider accepted it.
      status: result.status,
      provider: result.provider,
      providerMessageId: result.messageId ?? null,
      error: result.error ?? null,
      dedupeKey: result.ok ? undefined : null,
      // sentAt stays the claim time (`now`): the 24 h window above is measured on the same clock.
    },
  });

  if (result.status === "SKIPPED_UNCONFIGURED") return "skipped_unconfigured";
  return result.ok ? "sent" : "failed";
}

/** Records a transactional (non-rate-limited) message such as a receipt. */
export async function logTransactionalNotification(args: {
  gymId: string;
  memberId: string;
  type: NotificationType;
  paymentId?: string;
  membershipId?: string;
  result: SendResult;
}): Promise<void> {
  const { result } = args;
  await prisma.notificationLog.create({
    data: {
      gymId: args.gymId,
      memberId: args.memberId,
      type: args.type,
      channel: "WHATSAPP",
      status: result.status,
      paymentId: args.paymentId ?? null,
      membershipId: args.membershipId ?? null,
      provider: result.provider,
      providerMessageId: result.messageId ?? null,
      error: result.error ?? null,
    },
  });
}

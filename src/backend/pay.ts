import { getGymSubscriptionLifecycle } from "@/backend/entitlements";
import { prisma } from "@/backend/prisma";
import { membershipBalance } from "@/shared/payments";
import { istAddDays, istToday } from "@/shared/ist-date";
import { expiryWarningDaysFor } from "@/backend/gym-settings";

export type PayKind = "DUE" | "RENEWAL" | "SETTLED";

export interface PayTarget {
  kind: PayKind;
  amount: number;
  gym: { id: string; name: string; upiId: string; upiMerchantName: string };
  member: { id: string; fullName: string; memberCode: string };
  /** Membership the payment applies to (dues) or is renewing. */
  membership: { id: string; planName: string; endDate: Date };
}

const membershipSelect = {
  id: true,
  endDate: true,
  fee: true,
  admissionFee: true,
  discount: true,
  plan: { select: { name: true, fee: true } },
  allocations: { where: { payment: { isReversed: false } }, select: { amount: true } },
} as const;

/**
 * Works out what a member should pay right now for a signed pay link.
 * Computed live, so an old WhatsApp link never asks for a stale amount:
 *  - outstanding balance on the linked (or a newer) membership → DUE
 *  - fully paid, still the latest membership and within the gym's expiry-warning days
 *    (or expired) → RENEWAL at the plan price
 *  - otherwise (dues just cleared, or already renewed and paid) → SETTLED, so a member who
 *    has just paid is never asked for a second, full renewal fee by the same link
 */
export async function resolvePayTarget(membershipId: string, now = new Date()): Promise<PayTarget | null> {
  const linked = await prisma.membership.findUnique({
    where: { id: membershipId },
    select: {
      ...membershipSelect,
      gym: { select: { id: true, name: true, upiId: true, upiMerchantName: true } },
      member: { select: { id: true, fullName: true, memberId: true, isArchived: true } },
    },
  });
  if (!linked || linked.member.isArchived) return null;
  const { status } = await getGymSubscriptionLifecycle(linked.gym.id, now);
  if (status === "SUSPENDED" || status === "NOT_FOUND") return null;

  const latest = await prisma.membership.findFirst({
    where: { memberId: linked.member.id, gymId: linked.gym.id },
    orderBy: { endDate: "desc" },
    select: membershipSelect,
  });

  const base = {
    gym: linked.gym,
    member: { id: linked.member.id, fullName: linked.member.fullName, memberCode: linked.member.memberId },
  };
  const view = (m: NonNullable<typeof latest>) => ({ id: m.id, planName: m.plan?.name ?? "Membership", endDate: m.endDate });

  const linkedBalance = membershipBalance(linked).balance;
  if (linkedBalance > 0.009) return { ...base, kind: "DUE", amount: linkedBalance, membership: view(linked) };

  if (latest && latest.id !== linked.id) {
    const latestBalance = membershipBalance(latest).balance;
    if (latestBalance > 0.009) return { ...base, kind: "DUE", amount: latestBalance, membership: view(latest) };
    return { ...base, kind: "SETTLED", amount: 0, membership: view(latest) };
  }

  const renewal = linked.plan?.fee ?? linked.fee;
  // Same window as the gym's "Expiring soon" list (Settings → expiry warning days, default 7).
  const renewalOpen = linked.endDate <= istAddDays(istToday(now), await expiryWarningDaysFor(linked.gym.id));
  if (!renewalOpen || renewal <= 0) return { ...base, kind: "SETTLED", amount: 0, membership: view(linked) };
  return { ...base, kind: "RENEWAL", amount: renewal, membership: view(linked) };
}

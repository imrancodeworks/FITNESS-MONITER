// Pure, client-safe gate access rules. One source of truth for biometric
// punches, kiosk scans, LAN bridges and the dashboard.

import { membershipBalance } from "@/shared/payments";
import { istDayDiff } from "@/shared/time";
import { istEndOfDay, istStartOfDay } from "@/shared/ist-date";

export const ACCESS_STATUSES = ["ACTIVE", "SUSPENDED", "LOCKED_OUT"] as const;
export type AccessStatus = (typeof ACCESS_STATUSES)[number];

export const VERIFIED_STATUSES = ["ALLOWED", "REJECTED_UNPAID", "REJECTED_EXPIRED", "REJECTED_INACTIVE"] as const;
export type VerifiedStatus = (typeof VERIFIED_STATUSES)[number];

export const CHECK_IN_TYPES = ["MANUAL", "BIOMETRIC", "KIOSK_QR", "MOBILE_SCAN"] as const;
export type CheckInType = (typeof CHECK_IN_TYPES)[number];

export type PunchDirection = "IN" | "OUT";

export const VERIFIED_STATUS_LABELS: Record<VerifiedStatus, string> = {
  ALLOWED: "Allowed",
  REJECTED_UNPAID: "Unpaid dues",
  REJECTED_EXPIRED: "Membership expired",
  REJECTED_INACTIVE: "Inactive / suspended",
};

export const CHECK_IN_TYPE_LABELS: Record<CheckInType, string> = {
  MANUAL: "Front desk",
  BIOMETRIC: "Biometric",
  KIOSK_QR: "Kiosk QR",
  MOBILE_SCAN: "Mobile scan",
};

export function isCheckInType(v: string): v is CheckInType {
  return (CHECK_IN_TYPES as readonly string[]).includes(v);
}

export function isVerifiedStatus(v: string): v is VerifiedStatus {
  return (VERIFIED_STATUSES as readonly string[]).includes(v);
}

export interface AccessFreeze {
  startDate: Date;
  endDate: Date;
  status: string;
}

export interface AccessMembership {
  id: string;
  startDate: Date;
  endDate: Date;
  fee: number;
  admissionFee: number | null;
  discount: number | null;
  allocations: { amount: number }[];
  plan: { name: string; fee: number } | null;
  freezes?: AccessFreeze[];
}

export interface AccessMember {
  isArchived: boolean;
  accessStatus: string;
  gender?: string | null;
  assignedSlot?: {
    startMinuteIst: number;
    endMinuteIst: number;
    ladiesOnly?: boolean;
    isActive?: boolean;
  } | null;
  memberships: AccessMembership[];
}

export interface AccessDecision {
  status: VerifiedStatus;
  allowed: boolean;
  reason: string;
  /** The membership in force (or the most recent one when none is). */
  membership: AccessMembership | null;
  balance: number;
  /** IST calendar days until the membership ends (negative when expired). */
  daysLeft: number | null;
  expiringSoon: boolean;
  /**
   * Denied only by a time-of-day rule (ladies-only window, assigned training slot): the member is
   * still entitled, just not at this minute. Never a reason to lock them out of the devices.
   */
  timeWindow?: boolean;
}

export interface AccessOptions {
  /** Deny entry while the current membership has an outstanding balance. Default true. */
  blockOnUnpaid?: boolean;
  /** Days before expiry at which a member is flagged "expiring soon". Default 7. */
  expiringSoonDays?: number;
  slotBookingEnabled?: boolean;
  ladiesOnlyWindows?: { startMinuteIst: number; endMinuteIst: number }[];
}

function deny(
  status: Exclude<VerifiedStatus, "ALLOWED">,
  reason: string,
  membership: AccessMembership | null,
  at: Date,
  balance = 0,
): AccessDecision {
  return {
    status,
    allowed: false,
    reason,
    membership,
    balance,
    daysLeft: membership ? istDayDiff(at, membership.endDate) : null,
    expiringSoon: false,
  };
}

function isInsideIstWindow(minute: number, startMinuteIst: number, endMinuteIst: number): boolean {
  return startMinuteIst <= endMinuteIst
    ? minute >= startMinuteIst && minute < endMinuteIst
    : minute >= startMinuteIst || minute < endMinuteIst;
}

/**
 * Decides whether a member may enter at `at`.
 * Note: a stored LOCKED_OUT status is derived and does not by itself deny —
 * a member who just renewed is let in and their device access is re-synced.
 * SUSPENDED is a manual staff decision and always denies.
 */
export function evaluateAccess(member: AccessMember, at: Date, opts: AccessOptions = {}): AccessDecision {
  const blockOnUnpaid = opts.blockOnUnpaid ?? true;
  const soonDays = opts.expiringSoonDays ?? 7;
  const byEndDesc = [...member.memberships].sort((a, b) => b.endDate.getTime() - a.endDate.getTime());
  const latest = byEndDesc[0] ?? null;

  if (member.isArchived) return deny("REJECTED_INACTIVE", "Member is archived", latest, at);
  if (member.accessStatus === "SUSPENDED") return deny("REJECTED_INACTIVE", "Access suspended by staff", latest, at);
  const current = byEndDesc.find((m) => istStartOfDay(m.startDate) <= at && at <= istEndOfDay(m.endDate)) ?? null;
  if (!current) {
    const upcoming = byEndDesc.find((m) => istStartOfDay(m.startDate) > at);
    if (upcoming) return deny("REJECTED_INACTIVE", "Membership has not started yet", upcoming, at);
    return deny("REJECTED_EXPIRED", latest ? "Membership expired" : "No membership on record", latest, at);
  }

  const isFrozen = current.freezes?.some(
    (f) => f.status === "ACTIVE" && istStartOfDay(f.startDate) <= at && at <= istEndOfDay(f.endDate),
  );
  if (isFrozen) {
    return deny("REJECTED_INACTIVE", "Membership is frozen/paused", current, at);
  }

  const { balance } = membershipBalance(current);
  if (blockOnUnpaid && balance > 0.009) {
    return deny("REJECTED_UNPAID", "Outstanding dues on current membership", current, at, balance);
  }

  // Time-of-day rules come last: they only matter for a member who is otherwise entitled, and the
  // decision says so (timeWindow) so status sync never locks an entitled member out of the devices.
  if (opts.slotBookingEnabled) {
    const minute = (at.getUTCHours() * 60 + at.getUTCMinutes() + 330) % 1440;
    if (member.gender !== "FEMALE" && (opts.ladiesOnlyWindows ?? []).some((s) => isInsideIstWindow(minute, s.startMinuteIst, s.endMinuteIst))) {
      return { ...deny("REJECTED_INACTIVE", "Ladies-only training slot is active", current, at), timeWindow: true };
    }
    if (member.assignedSlot && member.assignedSlot.isActive !== false && !isInsideIstWindow(minute, member.assignedSlot.startMinuteIst, member.assignedSlot.endMinuteIst)) {
      return { ...deny("REJECTED_INACTIVE", "Outside assigned training slot window", current, at), timeWindow: true };
    }
  }

  const daysLeft = istDayDiff(at, current.endDate);
  return {
    status: "ALLOWED",
    allowed: true,
    reason: "Membership active",
    membership: current,
    balance: Math.max(balance, 0),
    daysLeft,
    expiringSoon: daysLeft <= soonDays,
  };
}

/**
 * Stored access status implied by a decision (SUSPENDED is never auto-changed). A time-window
 * denial keeps the member ACTIVE: device access groups cannot follow time-of-day slots, and the
 * daily sweep runs at 00:05 IST, outside almost every slot.
 */
export function derivedAccessStatus(current: string, decision: AccessDecision): AccessStatus {
  if (current === "SUSPENDED") return "SUSPENDED";
  return decision.allowed || decision.timeWindow ? "ACTIVE" : "LOCKED_OUT";
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

/**
 * The plan to show for a member: the one running today; otherwise the next one booked;
 * otherwise the last one that ended. A renewal booked early never hides the running plan.
 */
export function pickCurrentMembership<T extends { startDate: Date; endDate: Date }>(memberships: T[], at: Date = new Date()): T | undefined {
  const latestFirst = [...memberships].sort((a, b) => b.endDate.getTime() - a.endDate.getTime());
  return (
    latestFirst.find((m) => istStartOfDay(m.startDate) <= at && at <= istEndOfDay(m.endDate)) ??
    latestFirst.filter((m) => istStartOfDay(m.startDate) > at).at(-1) ??
    latestFirst[0]
  );
}

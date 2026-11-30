// Pure, client-safe gate access rules. One source of truth for biometric
// punches, kiosk scans, LAN bridges and the dashboard.

import { membershipBalance } from "@/lib/payments";
import { istDayDiff } from "@/lib/time";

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
  if (opts.slotBookingEnabled && member.gender !== "FEMALE" && (opts.ladiesOnlyWindows ?? []).some((s) => {
    const minute = (at.getUTCHours() * 60 + at.getUTCMinutes() + 330) % 1440;
    return s.startMinuteIst <= s.endMinuteIst ? minute >= s.startMinuteIst && minute < s.endMinuteIst : minute >= s.startMinuteIst || minute < s.endMinuteIst;
  })) return deny("REJECTED_INACTIVE", "Ladies-only training slot is active", latest, at);

  const current = byEndDesc.find((m) => m.startDate <= at && at < m.endDate) ?? null;
  if (!current) {
    const upcoming = byEndDesc.find((m) => m.startDate > at);
    if (upcoming) return deny("REJECTED_INACTIVE", "Membership has not started yet", upcoming, at);
    return deny("REJECTED_EXPIRED", latest ? "Membership expired" : "No membership on record", latest, at);
  }

  const isFrozen = current.freezes?.some((f) => f.status === "ACTIVE" && f.startDate <= at && at <= f.endDate);
  if (isFrozen) {
    return deny("REJECTED_INACTIVE", "Membership is frozen/paused", current, at);
  }

  const { balance } = membershipBalance(current);
  if (blockOnUnpaid && balance > 0.009) {
    return deny("REJECTED_UNPAID", "Outstanding dues on current membership", current, at, balance);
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

/** Stored access status implied by a decision (SUSPENDED is never auto-changed). */
export function derivedAccessStatus(current: string, decision: AccessDecision): AccessStatus {
  if (current === "SUSPENDED") return "SUSPENDED";
  return decision.allowed ? "ACTIVE" : "LOCKED_OUT";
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

// Pure, client-safe lead CRM and PT helpers.

import { formatINR, round2 } from "@/shared/payments";
import { istDateKey } from "@/shared/time";

export const LEAD_STATUSES = ["NEW", "CONTACTED", "TRIAL_SCHEDULED", "TRIAL_ATTENDED", "WON", "LOST"] as const;
export type LeadStatusValue = (typeof LEAD_STATUSES)[number];

export const LEAD_SOURCES = [
  "WALK_IN",
  "INSTAGRAM_AD",
  "GOOGLE_MAPS",
  "MEMBER_REFERRAL",
  "OTHER",
  "RATE_CARD_QR",
  "INSTAGRAM",
  "REFERRAL",
] as const;
export type LeadSourceValue = (typeof LEAD_SOURCES)[number];

export const LEAD_STATUS_LABELS: Record<LeadStatusValue, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  TRIAL_SCHEDULED: "Trial scheduled",
  TRIAL_ATTENDED: "Trial attended",
  WON: "Won",
  LOST: "Lost",
};

export const LEAD_SOURCE_LABELS: Record<LeadSourceValue, string> = {
  WALK_IN: "Walk-in",
  INSTAGRAM_AD: "Instagram ad",
  GOOGLE_MAPS: "Google Maps",
  MEMBER_REFERRAL: "Member referral",
  OTHER: "Other",
  RATE_CARD_QR: "Rate Card QR",
  INSTAGRAM: "Instagram",
  REFERRAL: "Referral",
};

/** Column accent per stage (status semantics: green won, red lost, amber trial). */
export const LEAD_STATUS_TONE: Record<LeadStatusValue, string> = {
  NEW: "border-t-cyan-400",
  CONTACTED: "border-t-sky-400",
  TRIAL_SCHEDULED: "border-t-amber-400",
  TRIAL_ATTENDED: "border-t-violet-400",
  WON: "border-t-emerald-400",
  LOST: "border-t-rose-400",
};

export const FITNESS_GOALS = ["Weight Loss", "Muscle Gain", "General Fitness", "Strength", "Flexibility", "Sports Conditioning"] as const;
export const LOST_REASONS = ["Pricing High", "Joined Elsewhere", "Distance", "Timing Mismatch", "Not Interested", "No Response"] as const;

export function isLeadStatus(v: unknown): v is LeadStatusValue {
  return typeof v === "string" && (LEAD_STATUSES as readonly string[]).includes(v);
}

export function isLeadSource(v: unknown): v is LeadSourceValue {
  return typeof v === "string" && (LEAD_SOURCES as readonly string[]).includes(v);
}

/**
 * Leads the desk should act on today:
 *  - NEW (never contacted)
 *  - TRIAL_SCHEDULED whose trial is today or already overdue (not marked attended)
 *  - TRIAL_ATTENDED (hot — close them before they cool off)
 */
export function needsFollowUpToday(
  lead: { status: string; trialDate?: Date | string | null; followUpDueDate?: Date | string | null },
  now: Date,
): boolean {
  if (lead.status === "WON" || lead.status === "LOST") return false;
  if (lead.status === "NEW" || lead.status === "TRIAL_ATTENDED") return true;
  if (lead.status === "TRIAL_SCHEDULED" && lead.trialDate) {
    return istDateKey(new Date(lead.trialDate)) <= istDateKey(now);
  }
  if (lead.followUpDueDate) {
    return istDateKey(new Date(lead.followUpDueDate)) <= istDateKey(now);
  }
  return false;
}

const trialFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function formatTrialDate(d: Date | string): string {
  return trialFmt.format(new Date(d));
}

/** Personalised WhatsApp follow-up text for the lead's current stage. */
export function leadFollowUpText(
  lead: { name: string; status: string; trialDate: Date | string | null; fitnessGoal: string | null },
  gymName: string,
): string {
  const first = lead.name.split(/\s+/)[0] ?? lead.name;
  const goal = lead.fitnessGoal ? ` for your ${lead.fitnessGoal.toLowerCase()} goal` : "";
  switch (lead.status) {
    case "TRIAL_SCHEDULED":
      return lead.trialDate
        ? `Hi ${first}, this is ${gymName}. Reminder: your FREE trial session is on ${formatTrialDate(lead.trialDate)}. Please carry a towel and water bottle. See you soon! 💪`
        : `Hi ${first}, this is ${gymName}. When would you like to come in for your FREE trial session?`;
    case "TRIAL_ATTENDED":
      return `Hi ${first}, thanks for training with us at ${gymName}! How did you find the trial? Join this week and we'll build a personalised plan${goal}. Reply to grab today's joining offer.`;
    case "LOST":
      return `Hi ${first}, it's ${gymName}. We'd love to have you back — we have new offers this month. Can we book you a free session?`;
    default:
      return `Hi ${first}, thanks for your interest in ${gymName}! We'd love to invite you for a FREE trial session${goal}. What day and time suits you?`;
  }
}

/** Serializable lead passed from the server page to the client board. */
export interface LeadDTO {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: string;
  status: LeadStatusValue;
  fitnessGoal: string | null;
  budget: number | null;
  notes: string | null;
  assignedTrainerId: string | null;
  assignedTrainerName: string | null;
  trialDate: string | null;
  trialAttended: boolean;
  lostReason: string | null;
  convertedMemberId: string | null;
  followUpDueDate: string | null;
  instagramPostId: string | null;
  lastContactedAt: string | null;
  createdAt: string;
}

// ─── PT commission ──────────────────────────────────────────

export const PT_STATUSES = ["ACTIVE", "COMPLETED", "CANCELLED"] as const;
export type PtStatus = (typeof PT_STATUSES)[number];

/** Commission booked at sale: fee × trainer %. */
export function ptCommission(packageFee: number, commissionPercent: number): number {
  return round2((packageFee * commissionPercent) / 100);
}

/**
 * Commission credited for session `n` (1-based) of `total`. Equal shares,
 * with the rounding remainder on the last session so the package's logs
 * always sum exactly to the booked commission.
 */
export function sessionCommission(totalCommission: number, total: number, n: number): number {
  const share = round2(totalCommission / total);
  return n === total ? round2(totalCommission - share * (total - 1)) : share;
}

/** Amount paid and still due on a PT package (reversed payments excluded by the caller). */
export function ptBalance(packageFee: number, payments: { amount: number }[]): { paid: number; balance: number } {
  const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
  return { paid, balance: round2(packageFee - paid) };
}

/** Receipt / WhatsApp label for a PT package. */
export function ptPackageLabel(totalSessions: number, trainerName: string): string {
  return `Personal Training · ${totalSessions} sessions with ${trainerName}`;
}

export function commissionPreview(packageFee: number, percent: number, sessions: number): string {
  const c = ptCommission(packageFee, percent);
  return `${formatINR(c)} (${formatINR(sessions > 0 ? c / sessions : 0)} per session)`;
}

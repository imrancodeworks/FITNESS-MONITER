// Pure, client-safe WhatsApp message builders shared by the automation
// engine and the 1-click desk buttons, so wording stays consistent.

import { formatINR } from "@/shared/payments";
import { normalizeIndianPhone } from "@/shared/phone";

/** "in 5 days" / "tomorrow" / "today" / "2 days ago" */
export function relativeDayPhrase(daysRemaining: number): string {
  if (daysRemaining === 0) return "today";
  if (daysRemaining === 1) return "tomorrow";
  if (daysRemaining > 1) return `in ${daysRemaining} days`;
  if (daysRemaining === -1) return "yesterday";
  return `${Math.abs(daysRemaining)} days ago`;
}

export function receiptMessageText(p: {
  memberName: string;
  gymName: string;
  amount: number;
  planName: string;
  receiptUrl: string;
}): string {
  return (
    `Hi ${p.memberName}, thank you for your payment of ${formatINR(p.amount)} towards ` +
    `${p.planName} at ${p.gymName}.\n\nYour receipt: ${p.receiptUrl}`
  );
}

export function expiryMessageText(p: {
  memberName: string;
  gymName: string;
  planName: string;
  daysRemaining: number;
  upiPayLink: string | null;
}): string {
  const when = relativeDayPhrase(p.daysRemaining);
  const head =
    p.daysRemaining >= 0
      ? `Hi ${p.memberName}, your ${p.planName} membership at ${p.gymName} expires ${when}.`
      : `Hi ${p.memberName}, your ${p.planName} membership at ${p.gymName} expired ${when}.`;
  const pay = p.upiPayLink ? `\n\nPay securely via UPI (GPay / PhonePe / Paytm): ${p.upiPayLink}` : "\n\nVisit the front desk to renew.";
  return `${head}${pay}`;
}

export function nudgeMessageText(p: { memberName: string; gymName: string; lastSeenDays: number }): string {
  return (
    `Hi ${p.memberName}, we've missed you at ${p.gymName}! It's been ${p.lastSeenDays} days since your last workout. ` +
    `Your progress is waiting — see you on the floor soon. 💪`
  );
}

/**
 * Desk reminder text (wa.me button), per the front-desk spec:
 * "Hi {Name}, your gym membership at {GymName} expires on {Date}. To avoid
 *  interruption, pay ₹{Amount} via UPI: {UpiLink}"
 */
export function deskReminderText(p: {
  memberName: string;
  gymName: string;
  dateLabel: string;
  isPast: boolean;
  amount: number;
  upiLink: string | null;
}): string {
  const verb = p.isPast ? "expired on" : "expires on";
  const pay = p.upiLink
    ? ` To avoid interruption, pay ${formatINR(p.amount)} via UPI: ${p.upiLink}`
    : ` To avoid interruption, please pay ${formatINR(p.amount)} at the front desk.`;
  return `Hi ${p.memberName}, your gym membership at ${p.gymName} ${verb} ${p.dateLabel}.${pay}`;
}

/** https://wa.me/91XXXXXXXXXX?text=… — returns null for invalid numbers. */
export function waMeLink(phone: string, text: string): string | null {
  const n = normalizeIndianPhone(phone);
  if (!n) return null;
  return `https://wa.me/${n.digits}?text=${encodeURIComponent(text)}`;
}

// Pure, client-safe Indian phone helpers.

export interface NormalizedPhone {
  /** E.164, e.g. "+919876543210" */
  e164: string;
  /** Country code + subscriber number without "+", e.g. "919876543210" (wa.me / Meta format) */
  digits: string;
  /** 10-digit national number, e.g. "9876543210" */
  national: string;
}

/**
 * Normalises Indian mobile numbers into E.164.
 *
 * Accepts "9876543210", "09876543210", "+91 98765-43210", "91 9876543210",
 * "0091 9876543210". Returns null for anything that is not a valid Indian
 * mobile number (10 digits starting 6–9).
 */
export function normalizeIndianPhone(raw: string | null | undefined): NormalizedPhone | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");

  if (digits.startsWith("0091")) digits = digits.slice(4);
  else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);

  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return { e164: `+91${digits}`, digits: `91${digits}`, national: digits };
}

/** Masks a number for logs: +91******3210 */
export function maskPhone(e164: string): string {
  return e164.length > 7 ? `${e164.slice(0, 3)}******${e164.slice(-4)}` : "***";
}

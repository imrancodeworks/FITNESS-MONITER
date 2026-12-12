/**
 * Formats a phone number into a masked string (e.g. "98*** **210" or "+91 98*** **210")
 * hiding the intermediate digits from staff.
 */
export function maskPhoneNumber(phone: string | null | undefined): string {
  if (!phone) return "";
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");

  if (digits.length < 6) {
    return "***";
  }

  // Standard 10-digit Indian mobile: "9876543210" -> "98*** **210"
  if (digits.length === 10) {
    return `${digits.slice(0, 2)}*** **${digits.slice(7)}`;
  }

  // 12-digit with 91 country code: "919876543210" -> "+91 98*** **210"
  if (digits.length === 12 && digits.startsWith("91")) {
    const core = digits.slice(2);
    return `+91 ${core.slice(0, 2)}*** **${core.slice(7)}`;
  }

  // Generic fallback: keep first 2 and last 3 digits
  return `${digits.slice(0, 2)}*****${digits.slice(-3)}`;
}

/**
 * Helper to mask or pass-through a phone number based on the masking flag.
 */
export function formatMemberPhone(phone: string | null | undefined, isMasked: boolean): string {
  if (!phone) return "";
  if (isMasked) {
    return maskPhoneNumber(phone);
  }
  return phone;
}

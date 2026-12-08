import { getGymSetting } from "@/lib/gym-settings";
import { can, type CapabilitySubject } from "@/lib/permissions";
import { isFeatureEnabled } from "@/lib/feature-flags";

/**
 * Anti-poaching phone masking check.
 * Managers and Owners (finance.view) always see unmasked phone numbers.
 * Front Desk and Trainers have phone numbers masked if the gym has enabled
 * `mask_member_phones_for_staff` in Settings.
 */
export async function shouldMaskPhones(gymId: string, role: CapabilitySubject): Promise<boolean> {
  // Managers/owners (and employees an admin granted "See full phone numbers") are never masked
  if (can(role, "phones.view")) {
    return false;
  }

  if (!(await isFeatureEnabled(gymId, "phone_masking"))) return false;

  const setting = await getGymSetting(gymId, "mask_member_phones_for_staff");
  return setting === "true" || setting === "1";
}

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

import { getGymSetting } from "@/backend/gym-settings";
import { can, type CapabilitySubject } from "@/shared/permissions";
import { isFeatureEnabled } from "@/backend/feature-flags";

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

export { maskPhoneNumber, formatMemberPhone } from "@/shared/phone-mask-format";

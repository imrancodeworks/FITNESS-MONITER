"use server";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireCapability, type StaffContext } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { isValidGstin, isValidUpiId } from "@/lib/payments";
import { getGymSettings, setGymSetting, type SettingKey } from "@/lib/gym-settings";
import { writeAudit } from "@/lib/audit";
import { encryptSecret } from "@/lib/crypto";
import { isFeatureEntitled } from "@/lib/entitlements";
import { FEATURE_FLAGS } from "@/lib/plan-catalog";
import { assertFeatureForAction } from "@/lib/feature-flags";

/** Writes settings for ONE gym (taken from the verified session) and audits before/after. */
async function saveGymSettings(
  ctx: StaffContext,
  gymId: string,
  entries: Partial<Record<SettingKey, string>>,
  action: string,
) {
  await prisma.$transaction(async (tx) => {
    const current = await getGymSettings(gymId, tx);
    const before: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(entries) as [SettingKey, string][]) {
      before[key] = current[key] ?? null;
      await setGymSetting(tx, gymId, key, value);
    }
    await writeAudit(tx, {
      gymId,
      action,
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "Setting",
      entityId: gymId,
      before,
      after: entries,
    });
  });
}

export interface GymProfileState {
  ok?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<"name" | "gstin" | "upiId" | "pincode" | "email", string>>;
}

function text(formData: FormData, key: string): string {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export async function updateGymSettings(_prev: GymProfileState, formData: FormData): Promise<GymProfileState> {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();

  const name = text(formData, "gymName");
  const gstin = text(formData, "gstin").toUpperCase();
  const upiId = text(formData, "upiId").toLowerCase();
  const pincode = text(formData, "pincode");
  const email = text(formData, "gymEmail");

  const fieldErrors: GymProfileState["fieldErrors"] = {};
  if (!name) fieldErrors.name = "Gym name is required.";
  if (gstin && !isValidGstin(gstin)) fieldErrors.gstin = "GSTIN must be 15 characters, e.g. 29ABCDE1234F1Z5.";
  if (upiId && !isValidUpiId(upiId)) fieldErrors.upiId = "UPI ID must look like name@bank (e.g. fitzone@okaxis).";
  if (pincode && !/^[1-9][0-9]{5}$/.test(pincode)) fieldErrors.pincode = "PIN code must be 6 digits.";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fieldErrors.email = "Enter a valid email.";
  if (Object.keys(fieldErrors).length) {
    return { error: "Please fix the highlighted fields.", fieldErrors };
  }

  const phone = text(formData, "gymPhone");
  const address = text(formData, "gymAddress");
  // GSTIN, UPI ID and contact details live on the Gym row (single source of
  // truth); the per-gym Setting rows hold the remaining preferences.
  const profile = {
    name,
    phone: phone || null,
    email: email || null,
    address: address || null,
    city: text(formData, "city") || null,
    state: text(formData, "state") || null,
    pincode: pincode || null,
    gstin: gstin || null,
    upiId,
    upiMerchantName: text(formData, "upiMerchantName") || name,
  };
  const prefs: Partial<Record<SettingKey, string>> = {};
  for (const field of ["currency", "receiptFooter", "expiryWarningDays"] as const) {
    const val = formData.get(field);
    if (typeof val === "string") prefs[field] = val.trim().slice(0, 500);
  }
  if (prefs.expiryWarningDays !== undefined && !/^\d{1,2}$/.test(prefs.expiryWarningDays)) delete prefs.expiryWarningDays;

  await prisma.$transaction(async (tx) => {
    const current = await getGymSettings(gym.id, tx);
    await tx.gym.update({ where: { id: gym.id }, data: profile });
    for (const [key, value] of Object.entries(prefs) as [SettingKey, string][]) {
      await setGymSetting(tx, gym.id, key, value);
    }
    await writeAudit(tx, {
      gymId: gym.id,
      action: "GYM_PROFILE_UPDATED",
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "Gym",
      entityId: gym.id,
      before: {
        name: gym.name,
        phone: gym.phone,
        email: gym.email,
        address: gym.address,
        city: gym.city,
        state: gym.state,
        pincode: gym.pincode,
        gstin: gym.gstin,
        upiId: gym.upiId,
        upiMerchantName: gym.upiMerchantName,
        currency: current.currency ?? null,
        receiptFooter: current.receiptFooter ?? null,
        expiryWarningDays: current.expiryWarningDays ?? null,
      },
      after: { ...profile, ...prefs },
    });
  });

  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateAdmissionFee(formData: FormData) {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();

  const enabled = formData.get("admissionFeeEnabled") === "true" ? "true" : "false";
  const amount = Number.parseFloat(formData.get("admissionFeeAmount")?.toString() || "0");
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) {
    throw new Error("Admission fee must be between ₹0 and ₹10,00,000.");
  }
  const description = (formData.get("admissionFeeDescription")?.toString() || "").trim().slice(0, 200);

  await saveGymSettings(
    ctx,
    gym.id,
    {
      admissionFeeEnabled: enabled,
      admissionFeeAmount: String(Math.round(amount * 100) / 100),
      admissionFeeDescription: description,
    },
    "ADMISSION_FEE_UPDATED",
  );

  revalidatePath("/settings");
}

export async function updatePaymentSettings(formData: FormData) {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();

  const entries: Partial<Record<SettingKey, string>> = {};
  for (const field of ["paymentMethodCash", "paymentMethodUPI", "paymentMethodBank"] as const) {
    entries[field] = formData.get(field) === "true" ? "true" : "false";
  }
  await saveGymSettings(ctx, gym.id, entries, "PAYMENT_SETTINGS_UPDATED");

  revalidatePath("/settings");
}

export async function addMembershipPlan(formData: FormData) {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();

  const name = (formData.get("name") as string)?.trim();
  const durationUnit = (formData.get("durationUnit") as string) === "DAYS" ? "DAYS" : "MONTHS";
  const durationRaw = parseInt(
    (formData.get("duration") || formData.get("durationMonths") || formData.get("durationDays")) as string,
    10
  );
  const fee = parseFloat(formData.get("fee") as string);
  const isActive = formData.get("isActive") === "true";

  if (!name || isNaN(durationRaw) || durationRaw < 1 || isNaN(fee) || fee < 0) {
    throw new Error("Invalid plan details");
  }

  const durationMonths = durationUnit === "MONTHS" ? durationRaw : null;
  const durationDays = durationUnit === "DAYS" ? durationRaw : null;

  await prisma.$transaction(async (tx) => {
    const plan = await tx.membershipPlan.create({
      data: { gymId: gym.id, name, durationUnit, durationMonths, durationDays, fee, isActive, order: 0 },
    });
    await writeAudit(tx, {
      gymId: gym.id,
      action: "PLAN_CREATED",
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "MembershipPlan",
      entityId: plan.id,
      after: { name, durationUnit, durationMonths, durationDays, fee, isActive },
    });
  });

  revalidatePath("/settings");
}

export async function toggleMembershipPlan(id: string, isActive: boolean) {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();
  await prisma.$transaction(async (tx) => {
    const res = await tx.membershipPlan.updateMany({ where: { id, gymId: gym.id }, data: { isActive } });
    if (res.count) {
      await writeAudit(tx, {
        gymId: gym.id,
        action: isActive ? "PLAN_ACTIVATED" : "PLAN_DEACTIVATED",
        actor: { userId: ctx.userId, role: ctx.role },
        entity: "MembershipPlan",
        entityId: id,
        after: { isActive },
      });
    }
  });
  revalidatePath("/settings");
}

export async function editMembershipPlan(formData: FormData) {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();
  const id = formData.get("id") as string;
  const name = (formData.get("name") as string)?.trim();
  const durationUnit = (formData.get("durationUnit") as string) === "DAYS" ? "DAYS" : "MONTHS";
  const durationRaw = parseInt(
    (formData.get("duration") || formData.get("durationMonths") || formData.get("durationDays")) as string,
    10
  );
  const fee = parseFloat(formData.get("fee") as string);

  if (!id || !name || isNaN(durationRaw) || durationRaw < 1 || isNaN(fee) || fee < 0) {
    throw new Error("Invalid plan details");
  }

  const durationMonths = durationUnit === "MONTHS" ? durationRaw : null;
  const durationDays = durationUnit === "DAYS" ? durationRaw : null;

  const existingPlan = await prisma.membershipPlan.findFirst({
    where: { id, gymId: gym.id },
    include: { _count: { select: { memberships: true } } },
  });

  if (!existingPlan) throw new Error("Plan not found");

  const versioned = existingPlan._count.memberships > 0;
  await prisma.$transaction(async (tx) => {
    let newPlanId = id;
    if (versioned) {
      // Referenced by memberships: retire the old plan and create a new one to preserve history.
      await tx.membershipPlan.update({ where: { id }, data: { isActive: false } });
      const created = await tx.membershipPlan.create({
        data: {
          gymId: gym.id,
          name,
          durationUnit,
          durationMonths,
          durationDays,
          fee,
          isActive: existingPlan.isActive,
          order: existingPlan.order,
        },
      });
      newPlanId = created.id;
    } else {
      await tx.membershipPlan.update({
        where: { id },
        data: { name, durationUnit, durationMonths, durationDays, fee },
      });
    }
    await writeAudit(tx, {
      gymId: gym.id,
      action: "PLAN_EDITED",
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "MembershipPlan",
      entityId: id,
      before: {
        name: existingPlan.name,
        durationUnit: existingPlan.durationUnit,
        durationMonths: existingPlan.durationMonths,
        durationDays: existingPlan.durationDays,
        fee: existingPlan.fee,
      },
      after: {
        name,
        durationUnit,
        durationMonths,
        durationDays,
        fee,
        versionedAs: versioned ? newPlanId : null,
      },
    });
  });

  revalidatePath("/settings");
}

export async function updateFeatureSettings(formData: FormData): Promise<void> {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();
  const getFlag = (k: string) => (formData.get(k) === "true" ? "true" : "false");
  const inputName = (key: string) => key === "phone_masking" ? "mask_member_phones_for_staff" : key;
  const requested = FEATURE_FLAGS.filter((key) => formData.get(inputName(key)) === "true");
  const entitlement = await Promise.all(requested.map(async (key) => [key, await isFeatureEntitled(gym.id, key)] as const));
  const unauthorized = entitlement.filter(([, allowed]) => !allowed).map(([key]) => key);
  if (unauthorized.length) {
    await prisma.$transaction((tx) => writeAudit(tx, {
      gymId: gym.id,
      action: "UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT",
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "Setting",
      entityId: gym.id,
      details: { attemptedFeatures: unauthorized },
    }));
    throw new Error(`UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT: upgrade this gym plan or request an administrator override (${unauthorized.join(", ")}).`);
  }
  const entitled = new Set((await Promise.all(FEATURE_FLAGS.map(async (key) => await isFeatureEntitled(gym.id, key) ? key : null))).filter((key): key is typeof FEATURE_FLAGS[number] => key !== null));
  const requestedEntries: Partial<Record<SettingKey, string>> = {};
  for (const key of FEATURE_FLAGS) {
    if (!entitled.has(key)) continue;
    requestedEntries[inputName(key) as SettingKey] = getFlag(inputName(key));
  }
  await saveGymSettings(
    ctx,
    gym.id,
    requestedEntries,
    "FEATURE_FLAGS_UPDATED",
  );
  revalidatePath("/", "layout");
  revalidatePath("/settings");
}

export async function updateGrowthSettings(formData: FormData): Promise<void> {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();

  const rawUrl = String(formData.get("googleReviewUrl") ?? "").trim();
  if (rawUrl && !rawUrl.startsWith("https://")) {
    throw new Error("Google Review URL must be a valid secure URL starting with https://");
  }

  const businessId = String(formData.get("instagramBusinessAccountId") ?? "").trim();
  const tokenRaw = String(formData.get("instagramAccessToken") ?? "").trim();
  if (businessId || tokenRaw) await assertFeatureForAction(gym.id, "instagram_roi");
  if (rawUrl) await assertFeatureForAction(gym.id, "referral_program");

  const entries: Partial<Record<SettingKey, string>> = {
    googleReviewUrl: rawUrl,
    instagramBusinessAccountId: businessId,
  };

  if (tokenRaw) {
    entries.instagramAccessToken = encryptSecret(tokenRaw);
  }

  await saveGymSettings(ctx, gym.id, entries, "GROWTH_SETTINGS_UPDATED");
  revalidatePath("/retention");
  revalidatePath("/marketing/instagram");
  revalidatePath("/settings");
}

export async function updateRetentionTemplates(formData: FormData): Promise<void> {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "retention_radar");

  const getTemplate = (k: string) => String(formData.get(k) ?? "").trim();

  await saveGymSettings(
    ctx,
    gym.id,
    {
      retention_template_absence_en: getTemplate("retention_template_absence_en"),
      retention_template_absence_ta: getTemplate("retention_template_absence_ta"),
      retention_template_absence_tanglish: getTemplate("retention_template_absence_tanglish"),
      retention_template_winback: getTemplate("retention_template_winback"),
    },
    "RETENTION_TEMPLATES_UPDATED",
  );

  revalidatePath("/retention");
  revalidatePath("/settings");
}

export async function updateDiscountCap(formData: FormData): Promise<void> {
  const ctx = await requireCapability("settings.manage");
  const gym = await getCurrentGym();
  const val = String(formData.get("maxFrontDeskDiscountPercent") ?? "").trim();
  const num = val === "" ? "" : String(Math.max(0, Math.min(100, Number.parseFloat(val) || 0)));
  await saveGymSettings(
    ctx,
    gym.id,
    { maxFrontDeskDiscountPercent: num },
    "DISCOUNT_CAP_UPDATED",
  );
  revalidatePath("/settings");
}

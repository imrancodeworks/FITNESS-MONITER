import type { Prisma, PrismaClient } from "@prisma/client";
import { cache } from "react";
import { prisma } from "@/backend/prisma";

/**
 * Per-gym key/value settings. Every read and write is scoped by gymId, which
 * callers must take from the verified staff session (getCurrentGym()) —
 * never from request input.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const SETTING_KEYS = [
  "admissionFeeEnabled",
  "admissionFeeAmount",
  "admissionFeeDescription",
  "paymentMethodCash",
  "paymentMethodUPI",
  "paymentMethodBank",
  "currency",
  "receiptFooter",
  "expiryWarningDays",
  "maxFrontDeskDiscountPercent",
  "multi_branch_hq",
  "member_app_otp",
  "trainer_payroll",
  "biometric_sync",
  "leads_board",
  "retention_radar",
  "retention_template_absence_en",
  "retention_template_absence_ta",
  "retention_template_absence_tanglish",
  "retention_template_winback",
  "cash_drawer_close",
  "mask_member_phones_for_staff",
  "phone_masking",
  "audit_log_viewer",
  "mobile_fingerprint_checkin",
  "public_rate_card",
  "referral_program",
  "instagram_roi",
  "diet_plans",
  "beginner_onboarding",
  "micro_pos",
  "amenity_credits",
  "slot_booking",
  "profit_loss_erp",
  "payrollBonusAmount",
  "payrollBonusLabel",
  "defaultPtCommissionPercent",
  "googleReviewUrl",
  "instagramBusinessAccountId",
  "instagramAccessToken",
  "carryOverUnusedDays",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

async function readGymSettings(gymId: string, db: Db): Promise<Partial<Record<SettingKey, string>>> {
  const rows = await db.setting.findMany({ where: { gymId }, select: { key: true, value: true } });
  const out: Partial<Record<SettingKey, string>> = {};
  for (const r of rows) {
    if ((SETTING_KEYS as readonly string[]).includes(r.key)) out[r.key as SettingKey] = r.value;
  }
  return out;
}

// React cache is request scoped. The verified gymId remains part of the cache key,
// and transaction clients bypass the request cache so writes are always observed.
const readRequestGymSettings = cache((gymId: string) => readGymSettings(gymId, prisma));

export function getGymSettings(gymId: string, db: Db = prisma): Promise<Partial<Record<SettingKey, string>>> {
  return db === prisma ? readRequestGymSettings(gymId) : readGymSettings(gymId, db);
}

export async function getGymSetting(gymId: string, key: SettingKey, db: Db = prisma): Promise<string | null> {
  if (db === prisma) return (await getGymSettings(gymId))[key] ?? null;
  const row = await db.setting.findUnique({ where: { gymId_key: { gymId, key } }, select: { value: true } });
  return row?.value ?? null;
}

export async function setGymSetting(db: Db, gymId: string, key: SettingKey, value: string, description?: string): Promise<void> {
  await db.setting.upsert({
    where: { gymId_key: { gymId, key } },
    update: { value, ...(description ? { description } : {}) },
    create: { gymId, key, value, ...(description ? { description } : {}) },
  });
}

/** Admission fee charged on a NEW membership at this gym (0 when disabled). */
export async function admissionFeeFor(gymId: string, db: Db = prisma): Promise<number> {
  const s = await getGymSettings(gymId, db);
  if (s.admissionFeeEnabled !== "true") return 0;
  const n = Number.parseFloat(s.admissionFeeAmount ?? "0");
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

export async function expiryWarningDaysFor(gymId: string, db: Db = prisma): Promise<number> {
  const v = Number.parseInt((await getGymSetting(gymId, "expiryWarningDays", db)) ?? "", 10);
  return Number.isInteger(v) && v >= 1 && v <= 90 ? v : 7;
}

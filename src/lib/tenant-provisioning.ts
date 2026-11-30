import bcrypt from "bcryptjs";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { FEATURE_FLAGS } from "@/lib/feature-flags";

export type TenantTier = "starter" | "pro" | "enterprise";
export type TenantInput = { name: string; slug: string; ownerEmail: string; ownerName: string; tier: TenantTier; password: string };
type Db = PrismaClient | Prisma.TransactionClient;

const STARTER: Record<(typeof FEATURE_FLAGS)[number], boolean> = {
  multi_branch_hq: false, member_app_otp: false, trainer_payroll: false, biometric_sync: false,
  leads_board: true, retention_radar: true, cash_drawer_close: true, mobile_fingerprint_checkin: false,
  public_rate_card: true, referral_program: true, instagram_roi: false, diet_plans: false,
  beginner_onboarding: false, micro_pos: false, amenity_credits: false, slot_booking: false, profit_loss_erp: true,
};
export function featureDefaultsForTier(tier: TenantTier): Record<(typeof FEATURE_FLAGS)[number], boolean> {
  if (tier === "starter") return { ...STARTER };
  if (tier === "pro") return { ...STARTER, member_app_otp: true, trainer_payroll: true, biometric_sync: true, beginner_onboarding: true, micro_pos: true, amenity_credits: true, slot_booking: true };
  return { ...featureDefaultsForTier("pro"), multi_branch_hq: true, instagram_roi: true, diet_plans: true };
}

export function validateTenantInput(input: TenantInput): TenantInput {
  const value = { ...input, name: input.name.trim(), slug: input.slug.trim().toLowerCase(), ownerEmail: input.ownerEmail.trim().toLowerCase(), ownerName: input.ownerName.trim() };
  if (value.name.length < 2 || value.name.length > 120) throw new Error("Gym name must be 2–120 characters.");
  if (!/^[a-z0-9](?:[a-z0-9-]{1,60}[a-z0-9])$/.test(value.slug)) throw new Error("Slug must be 3–62 lowercase letters, digits, or hyphens.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.ownerEmail) || value.ownerEmail.length > 254) throw new Error("Enter a valid owner email.");
  if (value.ownerName.length < 2 || value.ownerName.length > 100) throw new Error("Owner name must be 2–100 characters.");
  if (!["starter", "pro", "enterprise"].includes(value.tier)) throw new Error("Tier must be starter, pro, or enterprise.");
  if (value.password.length < 12 || value.password.length > 200) throw new Error("Initial password must be 12–200 characters.");
  return value;
}

export async function provisionTenantInTransaction(db: Db, input: TenantInput, passwordHash: string) {
  const data = validateTenantInput({ ...input, password: input.password || "unused-for-dry-run" });
  const [bySlug, byEmail] = await Promise.all([
    db.gym.findUnique({ where: { slug: data.slug }, select: { id: true, name: true } }),
    db.user.findUnique({ where: { email: data.ownerEmail }, select: { id: true, gymId: true, role: true, mustChangePassword: true } }),
  ]);
  if (bySlug || byEmail) {
    if (bySlug && byEmail?.gymId === bySlug.id && byEmail.role === "BRANCH_MANAGER") return { created: false, gymId: bySlug.id, name: bySlug.name };
    throw new Error("Gym slug or owner email is already in use by a different account.");
  }
  const gym = await db.gym.create({ data: { name: data.name, slug: data.slug, email: data.ownerEmail } });
  await db.user.create({ data: { gymId: gym.id, name: data.ownerName, email: data.ownerEmail, password: passwordHash, role: "BRANCH_MANAGER", mustChangePassword: true } });
  const planRows = [
    { name: "Monthly", durationMonths: 1, durationDays: null, durationUnit: "MONTHS", order: 1 },
    { name: "Quarterly", durationMonths: 3, durationDays: null, durationUnit: "MONTHS", order: 2 },
    { name: "Half-Yearly", durationMonths: 6, durationDays: null, durationUnit: "MONTHS", order: 3 },
    { name: "Yearly", durationMonths: 12, durationDays: null, durationUnit: "MONTHS", order: 4 },
    { name: "15-Day Pass", durationMonths: null, durationDays: 15, durationUnit: "DAYS", order: 5 },
  ];
  await db.membershipPlan.createMany({ data: planRows.map((p) => ({ gymId: gym.id, ...p, fee: 0 })) });
  const flags = featureDefaultsForTier(data.tier);
  await db.setting.createMany({ data: [...FEATURE_FLAGS.map((key) => ({ gymId: gym.id, key, value: String(flags[key]) })), { gymId: gym.id, key: "mask_member_phones_for_staff", value: "false" }] });
  await writeAudit(db, { gymId: gym.id, action: "GYM_PROVISIONED", entity: "Gym", entityId: gym.id, details: { tier: data.tier, plans: planRows.map((p) => p.name), featureFlags: flags } });
  return { created: true, gymId: gym.id, name: gym.name };
}

export async function provisionTenant(input: TenantInput, options: { dryRun?: boolean; db?: PrismaClient } = {}) {
  const data = { ...input, name: input.name.trim(), slug: input.slug.trim().toLowerCase(), ownerEmail: input.ownerEmail.trim().toLowerCase(), ownerName: input.ownerName.trim() };
  const db = options.db ?? prisma;
  const validated = validateTenantInput({ ...data, password: data.password || "Dry-run placeholder password" });
  const [existingGym, existingUser] = await Promise.all([
    db.gym.findUnique({ where: { slug: validated.slug }, select: { id: true, name: true } }),
    db.user.findUnique({ where: { email: validated.ownerEmail }, select: { id: true, gymId: true, role: true } }),
  ]);
  if (existingGym || existingUser) {
    if (existingGym && existingUser?.gymId === existingGym.id && existingUser.role === "BRANCH_MANAGER") return { created: false, gymId: existingGym.id, name: existingGym.name, dryRun: Boolean(options.dryRun) };
    throw new Error("Gym slug or owner email is already in use by a different account.");
  }
  if (options.dryRun) {
    return { created: false, dryRun: true, name: validated.name, slug: validated.slug, ownerEmail: validated.ownerEmail, tier: validated.tier, plans: 5, featureFlags: featureDefaultsForTier(validated.tier) };
  }
  if (!data.password) throw new Error("An initial password is required for a real provisioning run.");
  const hash = await bcrypt.hash(validated.password, 12);
  return db.$transaction(async (tx) => ({ ...(await provisionTenantInTransaction(tx, validated, hash)), dryRun: false }), { maxWait: 10_000, timeout: 30_000 });
}

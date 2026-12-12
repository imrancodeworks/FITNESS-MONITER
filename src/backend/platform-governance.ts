import { randomBytes } from "node:crypto";
import { resetRateLimit } from "@/backend/rate-limit";
import bcrypt from "bcryptjs";
import { Prisma, type PlanTier, type PrismaClient } from "@prisma/client";
import { defaultFeatureSettings, isFeatureFlag, PLAN_CATALOG, resolveEntitledFeatures, type FeatureFlag } from "@/shared/plan-catalog";
import { provisionTenantInTransaction, type TenantTier } from "@/backend/tenant-provisioning";
import { istAddDays, istEndOfDay, istStartOfDay, parseIstDay } from "@/shared/ist-date";
import { getGymSubscriptionState } from "@/backend/entitlements";
import { controlDb as prisma, prisma as gymDb } from "@/backend/prisma";
import { companySchemasEnabled, runInCompany } from "@/backend/tenancy/context";
import { acrossCompanies, claimCompanySchema, inGymCompany, locate, releaseCompanySchema } from "@/backend/tenancy/registry";
import { claimLoginEmail } from "@/backend/tenancy/directory";
import { sanitizeAuditJson } from "@/backend/audit-viewer";
import { writePlatformAudit, type PlatformAuditEntry } from "@/backend/platform-audit";
import { lockTenantQuotaChanges } from "@/backend/entitlements";
import { ensurePlanRules } from "@/backend/plan-rules";

type Db = PrismaClient | Prisma.TransactionClient;
const PAGE_SIZE = 50;
function transaction<T>(db: Db, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? (db as PrismaClient).$transaction(callback) : callback(db);
}

interface GymRow {
  id: string; name: string; slug: string | null; email: string | null; planTier: PlanTier; subscriptionStatus: "TRIAL" | "ACTIVE" | "GRACE" | "SUSPENDED";
  subscriptionEndsAt: Date | null; maxActiveMembers: number; maxStaffUsers: number; organizationId: string | null;
}

/** Every customer gym, wherever its tables are (TENANT_SCHEMAS). */
export function allCompanyGyms(): Promise<GymRow[]> {
  return acrossCompanies<GymRow>((from) => Prisma.sql`
    SELECT "id", "name", "slug", "email", "planTier"::text AS "planTier", "subscriptionStatus"::text AS "subscriptionStatus",
      "subscriptionEndsAt", "maxActiveMembers", "maxStaffUsers", "organizationId" FROM ${from("Gym")} g WHERE NOT "isDemo"
      AND NOT ("id" = 'default-gym' AND NOT EXISTS (SELECT 1 FROM ${from("User")} u WHERE u."gymId" = g."id"))`);
}

function overviewOf(gyms: GymRow[], starts: Date, expiringLimit: Date) {
  const count = (status: GymRow["subscriptionStatus"]) => gyms.filter((g) => g.subscriptionStatus === status).length;
  const expiring = gyms.filter((g) => (g.subscriptionStatus === "ACTIVE" || g.subscriptionStatus === "TRIAL") && !!g.subscriptionEndsAt && g.subscriptionEndsAt >= starts && g.subscriptionEndsAt <= expiringLimit)
    .sort((a, b) => a.subscriptionEndsAt!.getTime() - b.subscriptionEndsAt!.getTime());
  return {
    totalGyms: gyms.length, active: count("ACTIVE"), trial: count("TRIAL"), grace: count("GRACE"), suspended: count("SUSPENDED"),
    expiringSevenDays: expiring.length,
    monthlyRecurringRevenue: gyms.filter((g) => g.subscriptionStatus === "ACTIVE").reduce((total, g) => total + PLAN_CATALOG[g.planTier].monthlyInr, 0),
    expiringSoon: expiring.slice(0, 20).map((g) => ({ id: g.id, name: g.name, slug: g.slug, planTier: g.planTier, subscriptionStatus: g.subscriptionStatus, subscriptionEndsAt: g.subscriptionEndsAt })),
  };
}

export async function getPlatformOverview(now = new Date(), db: Db = prisma) {
  await ensurePlanRules();
  const priceStarter = PLAN_CATALOG.STARTER.monthlyInr, priceGrowth = PLAN_CATALOG.GROWTH_PRO.monthlyInr, priceEnterprise = PLAN_CATALOG.ENTERPRISE.monthlyInr;
  const starts = istStartOfDay(now);
  const expiringLimit = istEndOfDay(istAddDays(starts, 7));
  if (companySchemasEnabled() && db === prisma) return overviewOf(await allCompanyGyms(), starts, expiringLimit);
  const [rows, expiringSoon] = await Promise.all([
    db.$queryRaw<{ totalGyms: bigint; active: bigint; trial: bigint; grace: bigint; suspended: bigint; expiringSevenDays: bigint; monthlyRecurringRevenue: bigint }[]>`
      SELECT COUNT(*) FILTER (WHERE NOT "isDemo") AS "totalGyms",
        COUNT(*) FILTER (WHERE NOT "isDemo" AND "subscriptionStatus" = 'ACTIVE') AS "active",
        COUNT(*) FILTER (WHERE NOT "isDemo" AND "subscriptionStatus" = 'TRIAL') AS "trial",
        COUNT(*) FILTER (WHERE NOT "isDemo" AND "subscriptionStatus" = 'GRACE') AS "grace",
        COUNT(*) FILTER (WHERE NOT "isDemo" AND "subscriptionStatus" = 'SUSPENDED') AS "suspended",
        COUNT(*) FILTER (WHERE NOT "isDemo" AND "subscriptionStatus" IN ('ACTIVE','TRIAL') AND "subscriptionEndsAt" >= ${starts} AND "subscriptionEndsAt" <= ${expiringLimit}) AS "expiringSevenDays",
        COALESCE(SUM(CASE WHEN NOT "isDemo" AND "subscriptionStatus" = 'ACTIVE' THEN
          CASE "planTier" WHEN 'STARTER' THEN ${priceStarter}::bigint WHEN 'GROWTH_PRO' THEN ${priceGrowth}::bigint WHEN 'ENTERPRISE' THEN ${priceEnterprise}::bigint ELSE 0 END
          ELSE 0 END), 0) AS "monthlyRecurringRevenue"
      FROM "Gym"`,
    db.gym.findMany({ where: { isDemo: false, subscriptionStatus: { in: ["ACTIVE", "TRIAL"] }, subscriptionEndsAt: { gte: starts, lte: expiringLimit } }, orderBy: { subscriptionEndsAt: "asc" }, take: 20, select: { id: true, name: true, slug: true, planTier: true, subscriptionStatus: true, subscriptionEndsAt: true } }),
  ]);
  const totals = rows[0]!;
  const number = (value: bigint) => Number(value);
  return { totalGyms: number(totals.totalGyms), active: number(totals.active), trial: number(totals.trial), grace: number(totals.grace), suspended: number(totals.suspended), expiringSevenDays: number(totals.expiringSevenDays), monthlyRecurringRevenue: number(totals.monthlyRecurringRevenue), expiringSoon };
}

export async function listPlatformGyms(input: { q?: string; planTier?: PlanTier; subscriptionStatus?: string; page?: number }) {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const where: Prisma.GymWhereInput = { isDemo: false };
  const q = input.q?.trim().slice(0, 80);
  if (companySchemasEnabled()) {
    const needle = q?.toLowerCase();
    const matches = (await allCompanyGyms())
      .filter((g) => !needle || g.name.toLowerCase().includes(needle) || !!g.slug?.startsWith(needle) || !!g.email?.startsWith(needle))
      .filter((g) => !input.planTier || g.planTier === input.planTier)
      .filter((g) => !["TRIAL", "ACTIVE", "GRACE", "SUSPENDED"].includes(input.subscriptionStatus ?? "") || g.subscriptionStatus === input.subscriptionStatus)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { gyms: matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: matches.length, page, pageSize: PAGE_SIZE, totalPages: Math.max(1, Math.ceil(matches.length / PAGE_SIZE)) };
  }
  // Case-insensitive: operators type "gold" for "Gold's Gym". Slugs are stored lower-case (prefix index).
  if (q) where.OR = [{ name: { contains: q, mode: "insensitive" } }, { slug: { startsWith: q.toLowerCase() } }, { email: { startsWith: q.toLowerCase() } }];
  if (input.planTier) where.planTier = input.planTier;
  if (["TRIAL", "ACTIVE", "GRACE", "SUSPENDED"].includes(input.subscriptionStatus ?? "")) where.subscriptionStatus = input.subscriptionStatus as "TRIAL" | "ACTIVE" | "GRACE" | "SUSPENDED";
  const [total, gyms] = await Promise.all([
    prisma.gym.count({ where }),
    prisma.gym.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, name: true, slug: true, email: true, planTier: true, subscriptionStatus: true, subscriptionEndsAt: true, maxActiveMembers: true, maxStaffUsers: true } }),
  ]);
  return { gyms, total, page, pageSize: PAGE_SIZE, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

export async function getPlatformGymDetail(gymId: string) {
  return inGymCompany(gymId, () => gymDetail(gymId));
}

async function gymDetail(gymId: string) {
  const gym = await gymDb.gym.findUnique({ where: { id: gymId }, select: { id: true, name: true, slug: true, email: true, planTier: true, subscriptionStatus: true, subscriptionStartsAt: true, subscriptionEndsAt: true, graceEndsAt: true, maxActiveMembers: true, maxStaffUsers: true, featureOverridesJson: true, billingNotes: true, lastRenewedAt: true, isDemo: true, branchCode: true, organization: { select: { id: true, name: true } } } });
  if (!gym) return null;
  const [activeMembers, activeStaff, liveState] = await Promise.all([
    gymDb.member.count({ where: { gymId, isArchived: false } }),
    gymDb.user.count({ where: { gymId, isActive: true, role: { in: ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] } } }),
    getGymSubscriptionState(gymId),
  ]);
  return { ...gym, activeMembers, activeStaff, liveState };
}

export async function createPlatformGym(input: { name: string; slug: string; ownerEmail: string; ownerName: string; password: string; planTier: PlanTier; status: "TRIAL" | "ACTIVE"; endsOn: string }, admin: { id: string; email: string }, ip: string | null, db: Db = prisma): Promise<{ id: string; name: string; slug: string | null }> {
  const endDay = parseIstDay(input.endsOn);
  if (!endDay) throw new Error("Choose a valid expiry date in IST.");
  const startsAt = istStartOfDay(new Date());
  const endsAt = istEndOfDay(endDay);
  if (endsAt <= startsAt) throw new Error("Expiry date must be today or later in IST.");
  const tier = input.planTier === "GROWTH_PRO" ? "pro" : input.planTier.toLowerCase() as TenantTier;
  const passwordHash = await bcrypt.hash(input.password, 12);
  await ensurePlanRules();
  if (companySchemasEnabled() && db === prisma) return createInOwnSchema(input, admin, ip);
  return transaction(db, async (tx) => {
    const duplicate = await tx.gym.findUnique({ where: { slug: input.slug }, select: { id: true } });
    const duplicateEmail = await tx.user.findUnique({ where: { email: input.ownerEmail.toLowerCase() }, select: { id: true } });
    if (duplicate || duplicateEmail) throw new Error("Gym slug or manager email is already in use.");
    const provisioned = await provisionTenantInTransaction(tx, { name: input.name, slug: input.slug, ownerEmail: input.ownerEmail, ownerName: input.ownerName, tier, password: input.password }, passwordHash, { adminId: admin.id, actorEmail: admin.email, ipAddress: ip });
    const gym = await tx.gym.update({ where: { id: provisioned.gymId }, data: { planTier: input.planTier, subscriptionStatus: input.status, subscriptionStartsAt: startsAt, subscriptionEndsAt: endsAt, graceEndsAt: istEndOfDay(istAddDays(endDay, 5)), maxActiveMembers: PLAN_CATALOG[input.planTier].maxActiveMembers, maxStaffUsers: PLAN_CATALOG[input.planTier].maxStaffUsers } });
    await writePlatformAudit(tx, { adminId: admin.id, actorEmail: admin.email, action: "PLATFORM_GYM_CREATED", targetGymId: gym.id, ipAddress: ip, afterJson: { planTier: gym.planTier, subscriptionStatus: gym.subscriptionStatus, subscriptionEndsAt: gym.subscriptionEndsAt } });
    return { id: gym.id, name: gym.name, slug: gym.slug };
  });
}

/** A new company gets its own tables. Slug and owner email stay unique across all of them. */
async function createInOwnSchema(input: Parameters<typeof createPlatformGym>[0], admin: { id: string; email: string }, ip: string | null): Promise<{ id: string; name: string; slug: string | null }> {
  const email = input.ownerEmail.toLowerCase();
  const taken = (await locate("Gym", "slug", input.slug)) || (await prisma.gym.findUnique({ where: { slug: input.slug }, select: { id: true } }));
  if (taken) throw new Error("Gym slug or manager email is already in use.");
  const schema = await claimCompanySchema();
  let releaseEmail: (() => Promise<void>) | null = null;
  try {
    releaseEmail = await claimLoginEmail(email, schema).catch(() => { throw new Error("Gym slug or manager email is already in use."); });
    return await runInCompany(schema, () => createPlatformGym(input, admin, ip, gymDb));
  } catch (err) {
    await releaseEmail?.();
    await releaseCompanySchema(schema);
    throw err;
  }
}

function validOverrides(value: Prisma.JsonValue): Partial<Record<FeatureFlag, boolean>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Partial<Record<FeatureFlag, boolean>> = {};
  for (const [key, enabled] of Object.entries(value)) if (isFeatureFlag(key) && typeof enabled === "boolean") out[key] = enabled;
  return out;
}

function entry(admin: { id: string; email: string }, ip: string | null, gymId: string, action: string, beforeJson: Prisma.InputJsonValue, afterJson: Prisma.InputJsonValue): PlatformAuditEntry {
  return { adminId: admin.id, actorEmail: admin.email, action, targetGymId: gymId, ipAddress: ip, beforeJson, afterJson };
}

/**
 * The way back in for an owner or manager who forgot their password (staff below them are reset by
 * their manager). Signs the account out everywhere and forces a new password at next sign-in.
 */
async function resetGymAdminPassword(gymId: string, email: string, admin: { id: string; email: string }, ip: string | null, db: Db) {
  const tempPassword = randomBytes(12).toString("base64url");
  const passwordHash = await bcrypt.hash(tempPassword, 12);
  await transaction(db, async (tx) => {
    const user = await tx.user.findFirst({ where: { email: email.trim().toLowerCase(), gymId, role: { in: ["CHAIN_OWNER", "BRANCH_MANAGER"] }, isActive: true }, select: { id: true, email: true, role: true } });
    if (!user) throw Object.assign(new Error("No active owner or manager of this gym has that email."), { status: 404 });
    await tx.user.update({ where: { id: user.id }, data: { password: passwordHash, mustChangePassword: true, sessionVersion: { increment: 1 } } });
    await writePlatformAudit(tx, entry(admin, ip, gymId, "PLATFORM_ADMIN_PASSWORD_RESET", {}, { userId: user.id, role: user.role }));
  });
  // Lift any lockout earned by guessing the old password.
  await resetRateLimit(`login:email:${email.trim().toLowerCase()}`);
  return { tempPassword };
}

export async function mutatePlatformGym(input: { gymId: string; action: "extend"; days: 30 | 90 | 365 } | { gymId: string; action: "extend-custom"; endsOn: string } | { gymId: string; action: "tier"; planTier: PlanTier } | { gymId: string; action: "suspend" | "reactivate"; reason: string } | { gymId: string; action: "limits"; maxActiveMembers: number; maxStaffUsers: number; note?: string } | { gymId: string; action: "override"; featureKey: string; enabled: boolean | null } | { gymId: string; action: "reset-password"; email: string }, admin: { id: string; email: string }, ip: string | null, db: Db = prisma): Promise<unknown> {
  if ((input.action === "suspend" || input.action === "reactivate") && input.reason.trim().length < 4) throw new Error("A reason of at least 4 characters is required.");
  if (input.action === "extend" && ![30, 90, 365].includes(input.days)) throw new Error("Choose a supported extension period.");
  if (input.action === "tier" && !["STARTER", "GROWTH_PRO", "ENTERPRISE"].includes(input.planTier)) throw new Error("Choose a supported plan tier.");
  await ensurePlanRules();
  if (companySchemasEnabled() && db === prisma) {
    const schema = await locate("Gym", "id", input.gymId);
    if (schema) return runInCompany(schema, () => mutatePlatformGym(input, admin, ip, gymDb));
  }
  if (input.action === "reset-password") return resetGymAdminPassword(input.gymId, input.email, admin, ip, db);
  return transaction(db, async (tx) => {
    const current = await tx.gym.findUnique({ where: { id: input.gymId }, select: { id: true, name: true, planTier: true, subscriptionStatus: true, subscriptionStartsAt: true, subscriptionEndsAt: true, graceEndsAt: true, maxActiveMembers: true, maxStaffUsers: true, featureOverridesJson: true, billingNotes: true } });
    if (!current) throw new Error("Gym not found.");
    if (input.action === "extend" || input.action === "extend-custom") {
      const customDate = input.action === "extend-custom" ? parseIstDay(input.endsOn) : null;
      if (input.action === "extend-custom" && !customDate) throw new Error("Choose a valid custom expiry date in IST.");
      const base = current.subscriptionEndsAt && current.subscriptionEndsAt > new Date() ? current.subscriptionEndsAt : istEndOfDay(new Date());
      const endsAt = input.action === "extend" ? istEndOfDay(istAddDays(base, input.days)) : istEndOfDay(customDate!);
      if (endsAt <= new Date()) throw new Error("Subscription expiry must be in the future.");
      const after = await tx.gym.update({ where: { id: current.id }, data: { subscriptionStatus: "ACTIVE", subscriptionEndsAt: endsAt, graceEndsAt: istEndOfDay(istAddDays(endsAt, 5)), lastRenewedAt: new Date() }, select: { subscriptionStatus: true, subscriptionEndsAt: true, graceEndsAt: true, lastRenewedAt: true } });
      await writePlatformAudit(tx, entry(admin, ip, current.id, "PLATFORM_SUBSCRIPTION_EXTENDED", { subscriptionStatus: current.subscriptionStatus, subscriptionEndsAt: current.subscriptionEndsAt }, after as Prisma.InputJsonValue));
      return after;
    }
    if (input.action === "tier") {
      if (input.planTier === "STARTER") {
        const branch = await tx.gym.findUnique({ where: { id: current.id }, select: { organization: { select: { _count: { select: { gyms: true } } } } } });
        if ((branch?.organization?._count.gyms ?? 0) > 1) throw Object.assign(new Error("The Starter plan is for a single location. Remove this gym from its chain before moving it to Starter."), { status: 409 });
      }
      await lockTenantQuotaChanges(current.id, tx);
      const overrides = validOverrides(current.featureOverridesJson);
      const entitled = resolveEntitledFeatures(input.planTier, overrides);
      const defaults = defaultFeatureSettings(input.planTier);
      const settings = await tx.setting.findMany({ where: { gymId: current.id, key: { in: [...Object.keys(defaults), "mask_member_phones_for_staff"] } }, select: { key: true, value: true } });
      const settingMap = new Map(settings.map((item) => [item.key, item.value]));
      for (const key of Object.keys(defaults) as FeatureFlag[]) {
        const settingKey = key === "phone_masking" ? "mask_member_phones_for_staff" : key;
        if (!entitled[key]) {
          if (overrides[key] !== true) {
            const keys = key === "phone_masking" ? ["phone_masking", "mask_member_phones_for_staff"] : [settingKey];
            for (const operationalKey of keys) await tx.setting.upsert({ where: { gymId_key: { gymId: current.id, key: operationalKey } }, create: { gymId: current.id, key: operationalKey, value: "false" }, update: { value: "false" } });
          }
        } else if (!settingMap.has(settingKey)) {
          await tx.setting.create({ data: { gymId: current.id, key: settingKey, value: String(defaults[key]) } });
        }
      }
      const after = await tx.gym.update({ where: { id: current.id }, data: { planTier: input.planTier, maxActiveMembers: PLAN_CATALOG[input.planTier].maxActiveMembers, maxStaffUsers: PLAN_CATALOG[input.planTier].maxStaffUsers }, select: { planTier: true, maxActiveMembers: true, maxStaffUsers: true } });
      await writePlatformAudit(tx, entry(admin, ip, current.id, "PLATFORM_GYM_TIER_CHANGED", { planTier: current.planTier, maxActiveMembers: current.maxActiveMembers, maxStaffUsers: current.maxStaffUsers }, after as Prisma.InputJsonValue));
      return after;
    }
    if (input.action === "limits") {
      if (!Number.isInteger(input.maxActiveMembers) || input.maxActiveMembers < 1 || input.maxActiveMembers > 100000) throw new Error("Member limit must be a whole number between 1 and 100000.");
      if (!Number.isInteger(input.maxStaffUsers) || input.maxStaffUsers < 1 || input.maxStaffUsers > 1000) throw new Error("Staff limit must be a whole number between 1 and 1000.");
      await lockTenantQuotaChanges(current.id, tx);
      const after = await tx.gym.update({ where: { id: current.id }, data: { maxActiveMembers: input.maxActiveMembers, maxStaffUsers: input.maxStaffUsers }, select: { maxActiveMembers: true, maxStaffUsers: true } });
      await writePlatformAudit(tx, entry(admin, ip, current.id, "PLATFORM_GYM_LIMITS_CHANGED", { maxActiveMembers: current.maxActiveMembers, maxStaffUsers: current.maxStaffUsers }, { ...after, ...(input.note ? { note: input.note } : {}) } as Prisma.InputJsonValue));
      return after;
    }
    if (input.action === "suspend" || input.action === "reactivate") {
      const note = input.reason.trim().slice(0, 1000);
      const billingNotes = [current.billingNotes, `${new Date().toISOString()} ${input.action.toUpperCase()}: ${note}`].filter(Boolean).join("\n").slice(-4000);
      const status = input.action === "suspend" ? "SUSPENDED" : "ACTIVE";
      await tx.gym.update({ where: { id: current.id }, data: { subscriptionStatus: status, billingNotes } });
      await writePlatformAudit(tx, entry(admin, ip, current.id, input.action === "suspend" ? "PLATFORM_GYM_SUSPENDED" : "PLATFORM_GYM_REACTIVATED", { subscriptionStatus: current.subscriptionStatus, billingNotes: current.billingNotes }, { subscriptionStatus: status, reason: note }));
      return { subscriptionStatus: status };
    }
    if (input.action !== "override") throw new Error("Unsupported gym control action.");
    if (!isFeatureFlag(input.featureKey)) throw new Error("Unknown feature key.");
    const overrides = validOverrides(current.featureOverridesJson);
    if (input.enabled === null) delete overrides[input.featureKey];
    else overrides[input.featureKey] = input.enabled;
    const after = await tx.gym.update({ where: { id: current.id }, data: { featureOverridesJson: overrides as Prisma.InputJsonObject }, select: { featureOverridesJson: true } });
    await writePlatformAudit(tx, entry(admin, ip, current.id, "PLATFORM_FEATURE_OVERRIDE_CHANGED", current.featureOverridesJson as Prisma.InputJsonValue, after.featureOverridesJson as Prisma.InputJsonValue));
    return after;
  });
}

export async function listPlatformAudit(input: { action?: string; gymId?: string; from?: string; to?: string; page?: number }) {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const createdAt: Prisma.DateTimeFilter = {};
  if (input.from) { const from = parseIstDay(input.from); if (from) createdAt.gte = from; }
  if (input.to) { const to = parseIstDay(input.to); if (to) createdAt.lte = istEndOfDay(to); }
  const where: Prisma.PlatformAuditLogWhereInput = {
    ...(input.action?.trim() ? { action: { contains: input.action.trim().slice(0, 80), mode: "insensitive" } } : {}),
    ...(input.gymId?.trim() ? { targetGymId: input.gymId.trim().slice(0, 80) } : {}),
    ...(Object.keys(createdAt).length ? { createdAt } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.platformAuditLog.count({ where }),
    prisma.platformAuditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, adminId: true, actorEmail: true, action: true, targetGymId: true, ipAddress: true, beforeJson: true, afterJson: true, createdAt: true } }),
  ]);
  return { rows: rows.map((row) => ({ ...row, beforeJson: sanitizeAuditJson(row.beforeJson), afterJson: sanitizeAuditJson(row.afterJson) })), total, page, pageSize: PAGE_SIZE, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

export type PlatformSettingDefaults = ReturnType<typeof defaultFeatureSettings>;

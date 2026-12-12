import type { PlanTier, Prisma, PrismaClient } from "@prisma/client";
import { controlDb, prisma } from "@/backend/prisma";
import { companySchemasEnabled } from "@/backend/tenancy/context";
import { hitRateLimit } from "@/backend/rate-limit";
import { log } from "@/backend/logger";
import { writePlatformAudit } from "@/backend/platform-audit";
import {
  applyPlanRule,
  DEFAULT_PLAN_CATALOG,
  FEATURE_FLAGS,
  isFeatureFlag,
  PLAN_CATALOG,
  RATE_LIMIT_RULE_KEYS,
  RATE_LIMIT_RULES,
  type FeatureFlag,
  type PlanRateLimits,
  type PlanRuleOverride,
  type RateLimitRule,
} from "@/shared/plan-catalog";

/**
 * Super-Admin plan rules (Starter / Growth Pro / Enterprise): included members,
 * staff seats, price, modules and throttles. Saved rules live in PlatformPlanRule
 * and are overlaid onto the live PLAN_CATALOG, so quotas, feature gates, upgrade
 * prompts and rate limits everywhere read the same values.
 *
 * Each web worker re-reads the table at most every RULES_TTL_MS; the worker that
 * saves a rule applies it immediately.
 */
export const PLAN_TIERS: PlanTier[] = ["STARTER", "GROWTH_PRO", "ENTERPRISE"];
const RULES_TTL_MS = 15_000;
let loadedAt = 0;
let inflight: Promise<void> | null = null;

function parseFeatures(value: Prisma.JsonValue): FeatureFlag[] {
  return Array.isArray(value) ? value.filter((item): item is FeatureFlag => typeof item === "string" && isFeatureFlag(item)) : [];
}
function parseRateLimits(value: Prisma.JsonValue): Partial<PlanRateLimits> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Partial<PlanRateLimits> = {};
  for (const key of RATE_LIMIT_RULE_KEYS) {
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw === "number" && Number.isInteger(raw)) out[key] = Math.min(RATE_LIMIT_RULES[key].max, Math.max(RATE_LIMIT_RULES[key].min, raw));
  }
  return out;
}

type PlanRuleRow = { maxActiveMembers: number; maxStaffUsers: number; featuresJson: Prisma.JsonValue; rateLimitsJson: Prisma.JsonValue };
function overrideFromRow(row: PlanRuleRow): PlanRuleOverride {
  return { maxActiveMembers: row.maxActiveMembers, maxStaffUsers: row.maxStaffUsers, features: parseFeatures(row.featuresJson), rateLimits: parseRateLimits(row.rateLimitsJson), monthlyInr: monthlyFromJson(row.rateLimitsJson) };
}

/** The effective values of a tier given its stored row (or the shipped defaults when there is none). */
function effectiveRule(tier: PlanTier, row: PlanRuleRow | null) {
  const base = DEFAULT_PLAN_CATALOG[tier];
  const o = row ? overrideFromRow(row) : null;
  return {
    maxActiveMembers: o?.maxActiveMembers ?? base.maxActiveMembers,
    maxStaffUsers: o?.maxStaffUsers ?? base.maxStaffUsers,
    monthlyInr: o?.monthlyInr ?? base.monthlyInr,
    features: o ? FEATURE_FLAGS.filter((key) => o.features.includes(key)) : [...base.features],
    rateLimits: { ...base.rateLimits, ...(o?.rateLimits ?? {}) },
  };
}

type Db = PrismaClient | Prisma.TransactionClient;

async function load(db: Db = prisma): Promise<void> {
  // A company transaction only sees its own schema; the rules live in the shared one.
  const rows = await (companySchemasEnabled() ? controlDb : db).platformPlanRule.findMany();
  const byTier = new Map(rows.map((row) => [row.planTier, row]));
  for (const tier of PLAN_TIERS) {
    const row = byTier.get(tier);
    applyPlanRule(tier, row ? overrideFromRow(row) : null);
  }
  loadedAt = Date.now();
}

/** Price is stored next to the throttles (`_monthlyInr`) so no extra column is needed. */
function monthlyFromJson(value: Prisma.JsonValue): number | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = (value as Record<string, unknown>)._monthlyInr;
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : undefined;
}

/** Makes PLAN_CATALOG reflect the saved Super-Admin rules (cheap: cached for 15 s). Never throws. */
export async function ensurePlanRules(force = false, db?: Db): Promise<void> {
  if (!force && Date.now() - loadedAt < RULES_TTL_MS) return;
  // Inside a caller's transaction, read through that transaction: a query on the global client
  // would wait for a second pool connection, which never frees up with connection_limit=1
  // (serverless) and expires the transaction.
  if (db && db !== prisma) {
    try { await load(db); } catch (error) { log.error("lib.plan-rules", "could not load plan rules in transaction; using last known values", error); }
    return;
  }
  if (!inflight) {
    inflight = load()
      .catch((error) => { log.error("lib.plan-rules", "could not load plan rules; using last known values", error); loadedAt = Date.now() - RULES_TTL_MS + 2_000; })
      .finally(() => { inflight = null; });
  }
  await inflight;
}

/** When this process last loaded the rules (ms epoch, 0 = never). Used by deep health / staging parity. */
export function planRulesLoadedAt(): number {
  return loadedAt;
}

export interface PlanRuleInput {
  maxActiveMembers: number;
  maxStaffUsers: number;
  monthlyInr: number;
  features: string[];
  rateLimits: Partial<Record<string, number>>;
  applyToExistingGyms: boolean;
}

export function validatePlanRule(input: PlanRuleInput): PlanRuleOverride & { monthlyInr: number } {
  if (!Number.isInteger(input.maxActiveMembers) || input.maxActiveMembers < 1 || input.maxActiveMembers > 100000) throw new Error("Member limit must be a whole number between 1 and 100000.");
  if (!Number.isInteger(input.maxStaffUsers) || input.maxStaffUsers < 1 || input.maxStaffUsers > 1000) throw new Error("Staff limit must be a whole number between 1 and 1000.");
  if (!Number.isInteger(input.monthlyInr) || input.monthlyInr < 0 || input.monthlyInr > 1_000_000) throw new Error("Monthly price must be a whole number of rupees.");
  const unknown = input.features.filter((key) => !isFeatureFlag(key));
  if (unknown.length) throw new Error("Unknown feature key.");
  const rateLimits: Partial<PlanRateLimits> = {};
  for (const key of RATE_LIMIT_RULE_KEYS) {
    const value = input.rateLimits[key];
    if (value === undefined) continue;
    const rule = RATE_LIMIT_RULES[key];
    if (!Number.isInteger(value) || value < rule.min || value > rule.max) throw new Error(`${rule.label} must be a whole number between ${rule.min} and ${rule.max}.`);
    rateLimits[key] = value;
  }
  return { maxActiveMembers: input.maxActiveMembers, maxStaffUsers: input.maxStaffUsers, monthlyInr: input.monthlyInr, features: FEATURE_FLAGS.filter((key) => input.features.includes(key)), rateLimits };
}

/**
 * Saves a tier's rules. When `applyToExistingGyms` is set, gyms on this tier whose
 * member/staff limits still equal the previous plan default move to the new default;
 * gyms with a custom (negotiated) limit keep it. Everything is audited atomically.
 */
export async function savePlanRule(tier: PlanTier, input: PlanRuleInput | null, admin: { id: string; email: string }, ip: string | null, db: PrismaClient | Prisma.TransactionClient = prisma) {
  if (!PLAN_TIERS.includes(tier)) throw new Error("Choose a supported plan tier.");
  const next = input ? validatePlanRule(input) : null;
  const after = next ? effectiveRule(tier, { maxActiveMembers: next.maxActiveMembers, maxStaffUsers: next.maxStaffUsers, featuresJson: [...next.features], rateLimitsJson: { ...next.rateLimits, _monthlyInr: next.monthlyInr } }) : effectiveRule(tier, null);
  const applyToExisting = input ? input.applyToExistingGyms : true;
  const run = <T,>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => (db === prisma ? prisma.$transaction(fn) : fn(db as Prisma.TransactionClient));
  const result = await run(async (tx) => {
    // One rule change at a time per tier, and no quota check can interleave with the limit move.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`plan-rule:${tier}`}, 0)) IS NULL AS locked`;
    // Read "before" only once the lock is held: a concurrent save by another operator (or another
    // worker's stale cache) must not make this save move the wrong gyms or audit stale values.
    const before = effectiveRule(tier, await tx.platformPlanRule.findUnique({ where: { planTier: tier }, select: { maxActiveMembers: true, maxStaffUsers: true, featuresJson: true, rateLimitsJson: true } }));
    if (next) {
      const data = { maxActiveMembers: next.maxActiveMembers, maxStaffUsers: next.maxStaffUsers, featuresJson: next.features as unknown as Prisma.InputJsonValue, rateLimitsJson: { ...next.rateLimits, _monthlyInr: next.monthlyInr } as Prisma.InputJsonValue, updatedBy: admin.email };
      await tx.platformPlanRule.upsert({ where: { planTier: tier }, create: { planTier: tier, ...data }, update: data });
    } else {
      await tx.platformPlanRule.deleteMany({ where: { planTier: tier } });
    }
    let membersMoved = 0;
    let staffMoved = 0;
    if (applyToExisting) {
      if (before.maxActiveMembers !== after.maxActiveMembers) membersMoved = (await tx.gym.updateMany({ where: { planTier: tier, isDemo: false, OR: [{ maxActiveMembers: before.maxActiveMembers }, { maxActiveMembers: null }] }, data: { maxActiveMembers: after.maxActiveMembers } })).count;
      if (before.maxStaffUsers !== after.maxStaffUsers) staffMoved = (await tx.gym.updateMany({ where: { planTier: tier, isDemo: false, OR: [{ maxStaffUsers: before.maxStaffUsers }, { maxStaffUsers: null }] }, data: { maxStaffUsers: after.maxStaffUsers } })).count;
    }
    await writePlatformAudit(tx, {
      adminId: admin.id, actorEmail: admin.email, action: next ? "PLATFORM_PLAN_RULE_CHANGED" : "PLATFORM_PLAN_RULE_RESET", ipAddress: ip,
      beforeJson: { planTier: tier, maxActiveMembers: before.maxActiveMembers, maxStaffUsers: before.maxStaffUsers, monthlyInr: before.monthlyInr, features: before.features, rateLimits: before.rateLimits } as Prisma.InputJsonValue,
      afterJson: { planTier: tier, maxActiveMembers: after.maxActiveMembers, maxStaffUsers: after.maxStaffUsers, monthlyInr: after.monthlyInr, features: [...after.features], rateLimits: after.rateLimits, gymsMemberLimitMoved: membersMoved, gymsStaffLimitMoved: staffMoved } as Prisma.InputJsonValue,
    });
    return { membersMoved, staffMoved };
  });
  // Outside a caller's transaction the table is the truth; inside one (tests) apply what was written.
  if (db === prisma) await ensurePlanRules(true);
  else applyPlanRule(tier, next);
  return { ...result, rule: PLAN_CATALOG[tier] };
}

/** Throttle value for `gymId`'s current plan (falls back to Starter values if the gym is missing). */
export async function planRateLimitFor(gymId: string, rule: RateLimitRule): Promise<{ limit: number; windowMs: number }> {
  await ensurePlanRules();
  const gym = await prisma.gym.findUnique({ where: { id: gymId }, select: { planTier: true } });
  return { limit: PLAN_CATALOG[gym?.planTier ?? "STARTER"].rateLimits[rule], windowMs: RATE_LIMIT_RULES[rule].windowMs };
}

/** Records a hit against the gym's plan throttle. `scope` identifies the caller (e.g. hashed IP). */
export async function hitPlanRateLimit(gymId: string, rule: RateLimitRule, scope: string): Promise<{ limited: boolean; limit: number }> {
  const { limit, windowMs } = await planRateLimitFor(gymId, rule);
  const result = await hitRateLimit(`plan:${rule}:${gymId}:${scope}`, limit, windowMs);
  return { limited: result.limited, limit };
}

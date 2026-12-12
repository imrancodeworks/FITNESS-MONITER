import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { PlanTier, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../src/backend/prisma";
import { applyPlanRule, DEFAULT_PLAN_CATALOG, FEATURE_FLAGS, GROWTH_PRO_FEATURES, OPERATIONAL_OPT_IN_FEATURES, PLAN_CATALOG, type FeatureFlag } from "../src/shared/plan-catalog";
import { featureDefaultsForTier, provisionTenant, type TenantInput } from "../src/backend/tenant-provisioning";
import { createPlatformGym, mutatePlatformGym } from "../src/backend/platform-governance";
import { assertActiveMemberQuota, getGymSubscriptionLifecycle, isFeatureEffectivelyEnabled, isFeatureEntitled, QuotaExceededError, subscriptionStatusAt } from "../src/backend/entitlements";
import { assertFeatureForAction, guardFeatureForApi } from "../src/backend/feature-flags";
import { applyFeatureSettings } from "../src/backend/feature-settings";
import { assertStaffChangeWithinQuota } from "../src/backend/staff-quota";
import { savePlanRule } from "../src/backend/plan-rules";
import { subscriptionLifecycle } from "../src/backend/jobs/definitions";
import { istAddDays, istEndOfDay, istStartOfDay } from "../src/shared/ist-date";

/**
 * Multi-tenancy, subscription lifecycle and 3-layer gating acceptance (TEN-01 … TEN-07).
 * Every request must pass Subscription live → Module entitlement & switch → Role capability.
 *
 * Fixtures that need real concurrency (TEN-03 sweep, TEN-05, TEN-06) are committed gyms
 * with no gym AuditLog rows, deleted afterwards; everything else runs in a rolled-back
 * transaction. Platform audit rows are append-only by design and stay (marked tenancy-test).
 */

const ROLLBACK = /ROLLBACK_TENANCY_FIXTURES/;
const rollback = () => { throw new Error("ROLLBACK_TENANCY_FIXTURES"); };
const fixtureGyms: string[] = [];
const tag = () => `tenancy-test-${randomUUID().slice(0, 8)}`;

after(async () => {
  for (const tier of ["STARTER", "GROWTH_PRO", "ENTERPRISE"] as PlanTier[]) applyPlanRule(tier, null);
  if (fixtureGyms.length) {
    const where = { gymId: { in: fixtureGyms } };
    await prisma.member.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.setting.deleteMany({ where });
    await prisma.membershipPlan.deleteMany({ where });
    await prisma.gym.deleteMany({ where: { id: { in: fixtureGyms } } });
  }
  await prisma.$disconnect();
});

type GymSeed = { tier?: PlanTier; status?: "TRIAL" | "ACTIVE" | "GRACE" | "SUSPENDED"; startsAt?: Date; endsAt?: Date; graceEndsAt?: Date | null; maxActiveMembers?: number | null; maxStaffUsers?: number | null; isDemo?: boolean; overrides?: Record<string, boolean> };
async function makeGym(db: PrismaClient | Prisma.TransactionClient, seed: GymSeed = {}, commit = false) {
  const slug = tag();
  const tier = seed.tier ?? "STARTER";
  const endsAt = seed.endsAt ?? istEndOfDay(istAddDays(new Date(), 365));
  const gym = await db.gym.create({ data: {
    name: slug, slug, planTier: tier, subscriptionStatus: seed.status ?? "ACTIVE", isDemo: seed.isDemo ?? false,
    subscriptionStartsAt: seed.startsAt ?? istStartOfDay(istAddDays(new Date(), -30)), subscriptionEndsAt: endsAt,
    graceEndsAt: seed.graceEndsAt === undefined ? istEndOfDay(istAddDays(endsAt, 5)) : seed.graceEndsAt,
    maxActiveMembers: seed.maxActiveMembers === undefined ? DEFAULT_PLAN_CATALOG[tier].maxActiveMembers : seed.maxActiveMembers,
    maxStaffUsers: seed.maxStaffUsers === undefined ? DEFAULT_PLAN_CATALOG[tier].maxStaffUsers : seed.maxStaffUsers,
    featureOverridesJson: seed.overrides ?? {},
  } });
  if (commit) fixtureGyms.push(gym.id);
  return gym;
}
const memberRows = (gymId: string, from: number, count: number) => Array.from({ length: count }, (_, i) => ({ gymId, memberId: `T${from + i}`, fullName: `Tenancy Member ${from + i}`, phoneNumber: `9${String(from + i).padStart(9, "0")}` }));

/** Runs real provisioning code (including its own $transaction) inside an outer transaction that is rolled back. */
function rollbackableClient(tx: Prisma.TransactionClient): PrismaClient {
  return new Proxy(tx, { get: (target, key) => (key === "$transaction" ? (fn: (t: Prisma.TransactionClient) => unknown) => fn(tx) : Reflect.get(target, key)) }) as unknown as PrismaClient;
}

describe("TEN-01 atomic gym provisioning (Super-Admin UI path and CLI)", () => {
  it("CLI --dry-run writes nothing and reports what it would create", () => {
    const slug = tag();
    const before = execFileSync(process.execPath, ["--import", "tsx", "scripts/onboard-gym.ts", "--dry-run", "--name", "Dry Run Gym", "--slug", slug, "--owner-email", `${slug}@example.test`, "--owner-name", "Dry Run Owner", "--tier", "pro"], { encoding: "utf8", env: { ...process.env, TENANT_OWNER_PASSWORD: "" } }); // dry run must not need the password
    const out = JSON.parse(before.trim().split("\n").pop()!);
    assert.equal(out.status, "DRY_RUN");
    assert.equal(out.plans, 5);
    for (const key of OPERATIONAL_OPT_IN_FEATURES) assert.equal(out.featureFlags[key], false, `${key} starts OFF`);
    return prisma.gym.findUnique({ where: { slug } }).then((gym) => assert.equal(gym, null, "dry run created no gym"));
  });

  it("live CLI run creates everything in one transaction, re-runs are idempotent, and a failure leaves nothing behind", async () => {
    const slug = tag();
    const input: TenantInput = { name: "CLI Provisioned Gym", slug, ownerEmail: `${slug}@example.test`, ownerName: "CLI Owner", tier: "pro", password: "cli-initial-password-1" };
    await assert.rejects(prisma.$transaction(async (tx) => {
      const db = rollbackableClient(tx);
      const first = await provisionTenant(input, { db });
      assert.equal(first.created, true);
      const gym = await tx.gym.findUniqueOrThrow({ where: { id: first.gymId }, include: { users: true, membershipPlans: true, settings: true } });
      assert.equal(gym.planTier, "GROWTH_PRO");
      assert.equal(gym.subscriptionStatus, "TRIAL");
      assert.equal(gym.users.length, 1);
      assert.equal(gym.users[0].role, "BRANCH_MANAGER");
      assert.equal(gym.users[0].mustChangePassword, true);
      assert.notEqual(gym.users[0].password, input.password, "password stored hashed");
      assert.deepEqual(gym.membershipPlans.map((p) => p.name).sort(), ["15-Day Pass", "Half-Yearly", "Monthly", "Quarterly", "Yearly"]);
      const settings = Object.fromEntries(gym.settings.map((s) => [s.key, s.value]));
      for (const key of FEATURE_FLAGS) assert.ok(key in settings, `setting row for ${key}`);
      for (const key of OPERATIONAL_OPT_IN_FEATURES) assert.equal(settings[key], "false", `${key} opt-in starts OFF`);
      assert.equal(settings.retention_radar, "true");
      const platformAudit = await tx.platformAuditLog.findMany({ where: { targetGymId: gym.id, action: "GYM_PROVISIONED" } });
      assert.equal(platformAudit.length, 1, "GYM_PROVISIONED in PlatformAuditLog");
      assert.equal(platformAudit[0].actorEmail, "cli:tenant:create");
      assert.equal(await tx.auditLog.count({ where: { gymId: gym.id, action: "GYM_PROVISIONED" } }), 1);

      const again = await provisionTenant(input, { db });
      assert.equal(again.created, false, "re-run reports already provisioned");
      assert.equal(again.gymId, first.gymId);
      assert.equal(await tx.gym.count({ where: { slug } }), 1);
      assert.equal(await tx.user.count({ where: { gymId: gym.id } }), 1);
      assert.equal(await tx.membershipPlan.count({ where: { gymId: gym.id } }), 5);
      assert.equal(await tx.setting.count({ where: { gymId: gym.id } }), gym.settings.length);
      assert.equal(await tx.platformAuditLog.count({ where: { targetGymId: gym.id, action: "GYM_PROVISIONED" } }), 1);
      await assert.rejects(provisionTenant({ ...input, slug: tag() }, { db }), /already in use/, "same email under a different slug is refused");
      rollback();
    }, { timeout: 30_000 }), ROLLBACK);

    // Atomicity: a failure after the gym row is written rolls the whole tenant back.
    const failingSlug = tag();
    const failing: TenantInput = { ...input, slug: failingSlug, ownerEmail: `${failingSlug}@example.test` };
    const broken = new Proxy(prisma, { get: (target, key) => key === "$transaction"
      ? (fn: (tx: Prisma.TransactionClient) => Promise<unknown>, opts: object) => prisma.$transaction((tx) => fn(new Proxy(tx, { get: (t, k) => k === "membershipPlan" ? { createMany: () => { throw new Error("simulated failure"); } } : Reflect.get(t, k) }) as Prisma.TransactionClient), opts)
      : Reflect.get(target, key) }) as PrismaClient;
    await assert.rejects(provisionTenant(failing, { db: broken }), /simulated failure/);
    assert.equal(await prisma.gym.findUnique({ where: { slug: failingSlug } }), null, "no gym left behind");
    assert.equal(await prisma.user.findUnique({ where: { email: failing.ownerEmail } }), null, "no manager left behind");
  });

  it("Super-Admin path provisions the same tenant and records both governance rows", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const admin = await tx.platformAdmin.create({ data: { email: `${tag()}@test.local`, name: "Provisioning Admin", passwordHash: "x" } });
      const slug = tag();
      const gym = await createPlatformGym({ name: "UI Provisioned Gym", slug, ownerEmail: `${slug}@example.test`, ownerName: "UI Owner", password: "ui-initial-password-1", planTier: "ENTERPRISE", status: "ACTIVE", endsOn: "2027-12-31" }, admin, "203.0.113.5", tx);
      const users = await tx.user.findMany({ where: { gymId: gym.id } });
      assert.equal(users.length, 1);
      assert.equal(users[0].mustChangePassword, true);
      assert.equal(await tx.membershipPlan.count({ where: { gymId: gym.id } }), 5);
      const actions = (await tx.platformAuditLog.findMany({ where: { targetGymId: gym.id }, select: { action: true, adminId: true } })).map((r) => `${r.action}:${r.adminId === admin.id}`).sort();
      assert.deepEqual(actions, ["GYM_PROVISIONED:true", "PLATFORM_GYM_CREATED:true"]);
      await assert.rejects(createPlatformGym({ name: "Duplicate", slug, ownerEmail: `other-${slug}@example.test`, ownerName: "Dup", password: "ui-initial-password-1", planTier: "STARTER", status: "TRIAL", endsOn: "2027-12-31" }, admin, null, tx), /already in use/);
      rollback();
    }, { timeout: 30_000 }), ROLLBACK);
  });
});

describe("TEN-03 Layer 1: subscription lifecycle", () => {
  it("TRIAL/ACTIVE → GRACE (5 IST days after expiry) → SUSPENDED, and a future start is suspended", () => {
    const endsAt = istEndOfDay(new Date("2027-03-10T06:00:00Z"));
    const graceEndsAt = istEndOfDay(istAddDays(endsAt, 5));
    const row = (status: "TRIAL" | "ACTIVE" | "GRACE" | "SUSPENDED", startsAt = new Date("2027-01-01T00:00:00Z")) => ({ subscriptionStatus: status, subscriptionStartsAt: startsAt, subscriptionEndsAt: endsAt, graceEndsAt });
    assert.equal(subscriptionStatusAt(row("TRIAL"), new Date("2027-03-10T18:00:00Z")), "TRIAL", "23:30 IST on the last day is still TRIAL");
    assert.equal(subscriptionStatusAt(row("ACTIVE"), new Date("2027-03-10T18:00:00Z")), "ACTIVE");
    assert.equal(subscriptionStatusAt(row("ACTIVE"), new Date("2027-03-10T18:31:00Z")), "GRACE", "00:01 IST next day enters grace");
    assert.equal(subscriptionStatusAt(row("TRIAL"), new Date("2027-03-12T00:00:00Z")), "GRACE", "trials get the same grace");
    assert.equal(subscriptionStatusAt(row("GRACE"), new Date(graceEndsAt.getTime() - 1)), "GRACE", "last grace millisecond");
    assert.equal(subscriptionStatusAt(row("GRACE"), new Date(graceEndsAt.getTime() + 1)), "SUSPENDED");
    assert.equal(subscriptionStatusAt(row("ACTIVE"), new Date(graceEndsAt.getTime() + 1)), "SUSPENDED", "even before the sweep has run");
    assert.equal(subscriptionStatusAt(row("ACTIVE", new Date("2027-04-01T00:00:00Z")), new Date("2027-03-01T00:00:00Z")), "SUSPENDED", "future start date");
    assert.equal(subscriptionStatusAt(row("SUSPENDED"), new Date("2027-02-01T00:00:00Z")), "SUSPENDED", "manual suspension wins");
  });

  it("grace reports the IST days left for the banner, and suspension closes every module", async () => {
    const now = new Date();
    const grace = await makeGym(prisma, { tier: "ENTERPRISE", status: "GRACE", endsAt: istEndOfDay(istAddDays(now, -2)), graceEndsAt: istEndOfDay(istAddDays(now, 3)) }, true);
    const lifecycle = await getGymSubscriptionLifecycle(grace.id, now);
    assert.equal(lifecycle.status, "GRACE");
    assert.equal(lifecycle.graceDaysRemaining, 3);
    assert.equal(await isFeatureEntitled(grace.id, "retention_radar"), true, "grace keeps full access");

    const suspended = await makeGym(prisma, { tier: "ENTERPRISE", status: "SUSPENDED" }, true);
    for (const key of FEATURE_FLAGS) assert.equal(await isFeatureEntitled(suspended.id, key), false, `${key} closed while suspended`);
    const blocked = await guardFeatureForApi(suspended.id, "leads_board");
    assert.equal(blocked?.status, 403);
  });

  it("the daily sweep moves expired gyms to GRACE then SUSPENDED, audits each transition once, and is idempotent", async () => {
    const now = new Date();
    const expired = await makeGym(prisma, { status: "ACTIVE", endsAt: istEndOfDay(istAddDays(now, -1)), graceEndsAt: null }, true);
    const trialExpired = await makeGym(prisma, { status: "TRIAL", endsAt: istEndOfDay(istAddDays(now, -2)), graceEndsAt: null }, true);
    const graceOver = await makeGym(prisma, { status: "GRACE", endsAt: istEndOfDay(istAddDays(now, -7)), graceEndsAt: istEndOfDay(istAddDays(now, -1)) }, true);
    const healthy = await makeGym(prisma, { status: "ACTIVE" }, true);
    const ids = [expired.id, trialExpired.id, graceOver.id, healthy.id];

    const dry = await subscriptionLifecycle({ now, dryRun: true }, ids);
    assert.deepEqual(dry, { wouldEnterGrace: 2, wouldSuspend: 1, dryRun: true });
    const first = await subscriptionLifecycle({ now, dryRun: false }, ids);
    assert.equal(first.enteredGrace, 2);
    assert.equal(first.suspended, 1);
    const states = Object.fromEntries((await prisma.gym.findMany({ where: { id: { in: ids } }, select: { id: true, subscriptionStatus: true, graceEndsAt: true } })).map((g) => [g.id, g]));
    assert.equal(states[expired.id].subscriptionStatus, "GRACE");
    assert.equal(states[expired.id].graceEndsAt?.getTime(), istAddDays(expired.subscriptionEndsAt!, 5).getTime(), "grace ends 5 IST days after expiry");
    assert.equal(states[trialExpired.id].subscriptionStatus, "GRACE");
    assert.equal(states[graceOver.id].subscriptionStatus, "SUSPENDED");
    assert.equal(states[healthy.id].subscriptionStatus, "ACTIVE");

    const second = await subscriptionLifecycle({ now, dryRun: false }, ids);
    assert.deepEqual([second.enteredGrace, second.suspended], [0, 0], "re-run changes nothing");
    const audit = await prisma.platformAuditLog.findMany({ where: { targetGymId: { in: ids } }, select: { targetGymId: true, action: true, actorEmail: true } });
    assert.deepEqual(audit.map((a) => `${a.targetGymId === graceOver.id ? "graceOver" : a.targetGymId === expired.id ? "expired" : "trial"}:${a.action}`).sort(), ["expired:SUBSCRIPTION_ENTERED_GRACE", "graceOver:SUBSCRIPTION_SUSPENDED", "trial:SUBSCRIPTION_ENTERED_GRACE"]);
    assert.ok(audit.every((a) => a.actorEmail === "system:daily-maintenance"));
  });
});

describe("TEN-04 Layer 2a/2b: plan matrix, opt-in switches and per-gym overrides", () => {
  it("STARTER unlocks only leads_board, GROWTH_PRO 14 modules, ENTERPRISE all 19", () => {
    assert.deepEqual([...PLAN_CATALOG.STARTER.features], ["leads_board"]);
    assert.equal(GROWTH_PRO_FEATURES.length, 14);
    assert.equal(PLAN_CATALOG.ENTERPRISE.features.length, 19);
    assert.equal(FEATURE_FLAGS.length, 19);
    assert.deepEqual([...OPERATIONAL_OPT_IN_FEATURES].sort(), ["biometric_sync", "instagram_roi", "micro_pos", "mobile_fingerprint_checkin", "phone_masking"]);
    for (const key of OPERATIONAL_OPT_IN_FEATURES) assert.ok(GROWTH_PRO_FEATURES.includes(key), `${key} is a Growth Pro module`);
  });

  it("entitled opt-in modules stay blocked on the server until switched ON; unentitled ones can never be switched on", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      for (const [tier, short] of [["STARTER", "starter"], ["GROWTH_PRO", "pro"], ["ENTERPRISE", "enterprise"]] as const) {
        const gym = await makeGym(tx, { tier });
        const manager = await tx.user.create({ data: { gymId: gym.id, name: "Switch Manager", email: `${gym.slug}@example.test`, password: "x", role: "BRANCH_MANAGER" } });
        const actor = { userId: manager.id, role: "BRANCH_MANAGER" };
        const defaults = featureDefaultsForTier(short);
        await tx.setting.createMany({ data: FEATURE_FLAGS.map((key) => ({ gymId: gym.id, key, value: String(defaults[key]) })) });
        const entitled: FeatureFlag[] = [];
        const enabled: FeatureFlag[] = [];
        for (const key of FEATURE_FLAGS) {
          if (await isFeatureEntitled(gym.id, key, tx)) entitled.push(key);
          if (await isFeatureEffectivelyEnabled(gym.id, key, tx)) enabled.push(key);
        }
        assert.deepEqual(entitled, [...PLAN_CATALOG[tier].features], `${tier} entitlement`);
        assert.deepEqual(enabled, PLAN_CATALOG[tier].features.filter((key) => !(OPERATIONAL_OPT_IN_FEATURES as readonly string[]).includes(key)), `${tier}: opt-ins start OFF`);
        for (const key of OPERATIONAL_OPT_IN_FEATURES) await assert.rejects(assertFeatureForAction(gym.id, key, tx), /disabled/, `${tier} ${key} blocked on the server while OFF`);

        if (tier !== "STARTER") {
          const form = new FormData();
          for (const key of OPERATIONAL_OPT_IN_FEATURES) form.set(key === "phone_masking" ? "mask_member_phones_for_staff" : key, "true");
          for (const key of enabled) form.set(key, "true");
          await applyFeatureSettings(actor, gym.id, form, tx);
          for (const key of OPERATIONAL_OPT_IN_FEATURES) assert.equal(await isFeatureEffectivelyEnabled(gym.id, key, tx), true, `${tier} ${key} ON after the switch`);
        } else {
          const form = new FormData();
          form.set("micro_pos", "true");
          await assert.rejects(applyFeatureSettings(actor, gym.id, form, tx), /UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT/);
          assert.equal(await isFeatureEffectivelyEnabled(gym.id, "micro_pos", tx), false);
        }
      }
      rollback();
    }, { timeout: 30_000 }), ROLLBACK);
  });

  it("Super-Admin featureOverridesJson adds or removes one module cleanly and can be cleared", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const admin = await tx.platformAdmin.create({ data: { email: `${tag()}@test.local`, name: "Override Admin", passwordHash: "x" } });
      const starter = await makeGym(tx, { tier: "STARTER" });
      const growth = await makeGym(tx, { tier: "GROWTH_PRO" });
      await mutatePlatformGym({ gymId: starter.id, action: "override", featureKey: "retention_radar", enabled: true }, admin, null, tx);
      await mutatePlatformGym({ gymId: growth.id, action: "override", featureKey: "profit_loss_erp", enabled: false }, admin, null, tx);
      for (const key of FEATURE_FLAGS) {
        assert.equal(await isFeatureEntitled(starter.id, key, tx), key === "leads_board" || key === "retention_radar", `Starter+override ${key}`);
        assert.equal(await isFeatureEntitled(growth.id, key, tx), GROWTH_PRO_FEATURES.includes(key) && key !== "profit_loss_erp", `Growth-override ${key}`);
      }
      await mutatePlatformGym({ gymId: starter.id, action: "override", featureKey: "retention_radar", enabled: null }, admin, null, tx);
      assert.equal(await isFeatureEntitled(starter.id, "retention_radar", tx), false, "cleared override falls back to the plan");
      assert.equal(await tx.platformAuditLog.count({ where: { adminId: admin.id, action: "PLATFORM_FEATURE_OVERRIDE_CHANGED" } }), 3);
      rollback();
    }, { timeout: 30_000 }), ROLLBACK);
  });
});

describe("TEN-05 live PlatformPlanRule propagation under concurrent saves", () => {
  it("serializes two operators, moves default gyms through both changes, never touches negotiated or demo gyms, and resets cleanly", async () => {
    const operator = await prisma.platformAdmin.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true, email: true } });
    if (!operator) return assert.fail("needs one platform admin (npm run platform:admin)");
    const existing = await prisma.platformPlanRule.findUnique({ where: { planTier: "STARTER" } });
    if (existing) return assert.fail("STARTER already has a saved rule in this database; this test only runs against shipped defaults");
    const base = DEFAULT_PLAN_CATALOG.STARTER;
    const defaultGym = await makeGym(prisma, { tier: "STARTER" }, true);
    const nullGym = await makeGym(prisma, { tier: "STARTER", maxActiveMembers: null, maxStaffUsers: null }, true);
    const negotiated = await makeGym(prisma, { tier: "STARTER", maxActiveMembers: 77, maxStaffUsers: 2 }, true);
    const demo = await makeGym(prisma, { tier: "STARTER", isDemo: true }, true);
    const rule = (members: number, staff: number) => ({ maxActiveMembers: members, maxStaffUsers: staff, monthlyInr: base.monthlyInr, features: [...base.features], rateLimits: {}, applyToExistingGyms: true });
    const startedAt = new Date();
    try {
      // Both operators opened the page on the shipped defaults and press Save together.
      const [a, b] = await Promise.all([savePlanRule("STARTER", rule(53, 4), operator, "203.0.113.11"), savePlanRule("STARTER", rule(57, 5), operator, "203.0.113.12")]);
      const winner = (await prisma.platformPlanRule.findUniqueOrThrow({ where: { planTier: "STARTER" } }));
      const audits = await prisma.platformAuditLog.findMany({ where: { action: "PLATFORM_PLAN_RULE_CHANGED", createdAt: { gte: startedAt }, adminId: operator.id }, orderBy: { createdAt: "asc" } });
      assert.equal(audits.length, 2, "both saves audited");
      const [firstAudit, secondAudit] = audits.map((row) => ({ before: row.beforeJson as { maxActiveMembers: number; maxStaffUsers: number }, after: row.afterJson as { maxActiveMembers: number; maxStaffUsers: number } }));
      assert.equal(firstAudit.before.maxActiveMembers, base.maxActiveMembers);
      assert.equal(secondAudit.before.maxActiveMembers, firstAudit.after.maxActiveMembers, "second save saw the first one's result (serialized, not stale)");
      assert.equal(winner.maxActiveMembers, secondAudit.after.maxActiveMembers);
      assert.ok([a.membersMoved, b.membersMoved].every((n) => n >= 2), "each save moved the default-limit gyms");

      const rows = Object.fromEntries((await prisma.gym.findMany({ where: { id: { in: [defaultGym.id, nullGym.id, negotiated.id, demo.id] } }, select: { id: true, maxActiveMembers: true, maxStaffUsers: true } })).map((g) => [g.id, g]));
      assert.deepEqual([rows[defaultGym.id].maxActiveMembers, rows[defaultGym.id].maxStaffUsers], [winner.maxActiveMembers, winner.maxStaffUsers], "default gym followed both saves to the final rule");
      assert.deepEqual([rows[nullGym.id].maxActiveMembers, rows[nullGym.id].maxStaffUsers], [winner.maxActiveMembers, winner.maxStaffUsers]);
      assert.deepEqual([rows[negotiated.id].maxActiveMembers, rows[negotiated.id].maxStaffUsers], [77, 2], "negotiated limits untouched");
      assert.deepEqual([rows[demo.id].maxActiveMembers, rows[demo.id].maxStaffUsers], [base.maxActiveMembers, base.maxStaffUsers], "demo gyms untouched");
      assert.equal(PLAN_CATALOG.STARTER.maxActiveMembers, winner.maxActiveMembers, "the saving worker applies the rule immediately");
    } finally {
      await savePlanRule("STARTER", null, operator, null);
    }
    assert.equal(await prisma.platformPlanRule.findUnique({ where: { planTier: "STARTER" } }), null, "reset removes the stored rule");
    assert.deepEqual({ ...PLAN_CATALOG.STARTER, rateLimits: { ...PLAN_CATALOG.STARTER.rateLimits } }, { ...DEFAULT_PLAN_CATALOG.STARTER, rateLimits: { ...DEFAULT_PLAN_CATALOG.STARTER.rateLimits } }, "reset restores the shipped catalogue");
    const restored = await prisma.gym.findUniqueOrThrow({ where: { id: defaultGym.id }, select: { maxActiveMembers: true, maxStaffUsers: true } });
    assert.deepEqual(restored, { maxActiveMembers: base.maxActiveMembers, maxStaffUsers: base.maxStaffUsers }, "reset moves default gyms back");
    const reset = await prisma.platformAuditLog.findFirst({ where: { action: "PLATFORM_PLAN_RULE_RESET", createdAt: { gte: startedAt } } });
    assert.ok(reset?.beforeJson && reset.afterJson, "reset audited with before and after");
  });
});

describe("TEN-06 quota enforcement under concurrent requests", () => {
  /** What createMember does: lock, count, insert, all in one transaction. */
  const join = (gymId: string, n: number) => prisma.$transaction(async (tx) => {
    await assertActiveMemberQuota(gymId, 1, tx);
    await tx.member.create({ data: memberRows(gymId, n, 1)[0] });
  }, { timeout: 30_000 });
  const settle = async (jobs: Promise<unknown>[]) => {
    const results = await Promise.allSettled(jobs);
    const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    for (const r of rejected) assert.ok(r.reason instanceof QuotaExceededError, `only quota refusals expected, got ${r.reason}`);
    return { ok: results.length - rejected.length, refused: rejected.length };
  };

  it("member #50 is accepted exactly once, #51 never; archived members do not count; a +50 pack admits exactly 50 more", async () => {
    const admin = await prisma.platformAdmin.findFirst({ where: { isActive: true }, select: { id: true, email: true } });
    if (!admin) return assert.fail("needs one platform admin");
    const gym = await makeGym(prisma, { tier: "STARTER" }, true);
    await prisma.member.createMany({ data: memberRows(gym.id, 1, 48) });
    const active = () => prisma.member.count({ where: { gymId: gym.id, isArchived: false } });

    assert.deepEqual(await settle([join(gym.id, 49), join(gym.id, 1049)]), { ok: 2, refused: 0 }, "#49 and #50 both fit");
    assert.equal(await active(), 50);
    assert.deepEqual(await settle([join(gym.id, 51), join(gym.id, 1051)]), { ok: 0, refused: 2 }, "two concurrent #51 requests are both refused");
    assert.equal(await active(), 50);

    await prisma.member.createMany({ data: memberRows(gym.id, 2000, 1) });
    await prisma.member.updateMany({ where: { gymId: gym.id, memberId: "T2000" }, data: { isArchived: true } });
    assert.equal(await active(), 50, "archived row exists but is not active");
    await prisma.member.update({ where: { gymId_memberId: { gymId: gym.id, memberId: "T1" } }, data: { isArchived: true } });
    assert.deepEqual(await settle([join(gym.id, 3001), join(gym.id, 3002), join(gym.id, 3003)]), { ok: 1, refused: 2 }, "archiving one frees exactly one seat, even under contention");
    assert.equal(await active(), 50);

    await mutatePlatformGym({ gymId: gym.id, action: "limits", maxActiveMembers: DEFAULT_PLAN_CATALOG.STARTER.memberCeiling, maxStaffUsers: 3, note: "tenancy-test +50 pack" }, admin, null);
    assert.equal(DEFAULT_PLAN_CATALOG.STARTER.memberCeiling, 100);
    const burst = await settle(Array.from({ length: 60 }, (_, i) => join(gym.id, 4000 + i)));
    assert.deepEqual(burst, { ok: 50, refused: 10 }, "60 concurrent joins after the pack: exactly 50 accepted");
    assert.equal(await active(), 100);
    await assert.rejects(join(gym.id, 5000), QuotaExceededError, "#101 is blocked until the plan changes");
  });

  it("staff seats: the 3rd Starter seat goes to exactly one of two concurrent requests", async () => {
    const gym = await makeGym(prisma, { tier: "STARTER" }, true);
    const addStaff = (n: number) => prisma.$transaction(async (tx) => {
      await assertStaffChangeWithinQuota(tx, { gymId: gym.id, role: "FRONT_DESK", willBeActive: true });
      await tx.user.create({ data: { gymId: gym.id, name: `Seat ${n}`, email: `${gym.slug}-seat-${n}@example.test`, password: "x", role: "FRONT_DESK" } });
    }, { timeout: 30_000 });
    await prisma.user.createMany({ data: [1, 2].map((n) => ({ gymId: gym.id, name: `Seat ${n}`, email: `${gym.slug}-seat-${n}@example.test`, password: "x", role: "FRONT_DESK" as const })) });
    await prisma.user.create({ data: { gymId: gym.id, name: "Inactive", email: `${gym.slug}-inactive@example.test`, password: "x", role: "FRONT_DESK", isActive: false } });
    assert.deepEqual(await settle([addStaff(3), addStaff(4)]), { ok: 1, refused: 1 });
    assert.equal(await prisma.user.count({ where: { gymId: gym.id, isActive: true } }), 3);
  });
});

describe("TEN-07 cross-tenant isolation: static guarantees over every action and route", () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; });
  const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  const sources = walk("src").filter((p) => /\.(ts|tsx)$/.test(p));
  const actionFiles = sources.filter((p) => /^["']use server["'];?/m.test(read(p).slice(0, 200)));
  const routeFiles = sources.filter((p) => /[\\/]route\.ts$/.test(p));
  const GUARD = /\b(requireStaff|requireRole|requireCapability|requireBranchAccess|requireMemberSession|staffForRoute|requirePlatformAdmin|ownDevice|cronAuthError)\s*\(/;

  /** Actions that are public or self-scoped by design, each with the reason it is safe. */
  const PUBLIC_ACTIONS: Record<string, string> = {
    logout: "only clears the caller's own cookie",
    reportUiError: "telemetry counter, throttled per IP, stores no tenant data",
    submitRateCardLead: "public rate-card form; gym resolved from the signed public slug, plan-rate-limited",
    requestMemberOtp: "member sign-in; scoped by phone, throttled",
    verifyMemberOtp: "member sign-in; scoped by phone, throttled",
    pickMemberAccount: "signed short-lived account-pick token",
    memberLogout: "only clears the caller's own member cookie",
    submitPaymentClaim: "signed pay-link token decides the gym and membership",
    changeOwnPassword: "acts only on the signed-in user (getStaffContext) and checks the subscription itself",
  };

  it("every exported server action passes a guard before touching data (or is a documented public action)", () => {
    const unguarded: string[] = [];
    let total = 0;
    for (const file of actionFiles) {
      for (const chunk of read(file).split(/\nexport async function /).slice(1)) {
        const name = chunk.match(/^(\w+)/)![1];
        total += 1;
        if (PUBLIC_ACTIONS[name]) continue;
        const guardAt = chunk.search(GUARD);
        const dataAt = chunk.search(/\b(prisma|tx)\.\w+\.|getCurrentGym\(/);
        if (guardAt < 0 || (dataAt >= 0 && dataAt < guardAt)) unguarded.push(`${file}: ${name}`);
      }
    }
    assert.ok(total >= 70, `expected ≥ 70 server actions, found ${total}`);
    assert.deepEqual(unguarded, []);
  });

  it("no action or staff route takes the tenant from the request: gymId comes from the verified session", () => {
    const offenders: string[] = [];
    for (const file of [...actionFiles, ...routeFiles]) {
      if (/super-admin/.test(file)) continue; // platform operators address gyms by id on purpose (requirePlatformAdmin)
      const text = read(file);
      const reads = text.match(/(formData|fd)\.get\(["']gymId["']\)|searchParams\.get\(["']gymId["']\)|(body|input|data|parsed\.data)\.gymId\b/g) ?? [];
      for (const hit of reads) {
        // Public member check-in flows identify the gym on the shared check-in page; a signed-in staff session always wins.
        if (/webauthn[\\/]/.test(file) && /staff\?\.activeGymId \|\| parsed\.data\.gymId/.test(text)) continue;
        offenders.push(`${file}: ${hit}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it("every staff route handler goes through staffForRoute (subscription → module → capability) or its own documented auth", () => {
    const OWN_AUTH: Record<string, RegExp> = {
      "api/cron": /cronAuthError/, "api/health/deep": /cronAuthError/, "api/iclock": /adms/i, "adms/": /adms/, "api/hardware/punch": /apiKey|x-api-key|device/i,
      "api/kiosk/scan": /session/, "api/kiosk/feed": /session|kiosk/, "api/webauthn": /getStaffContext|getMemberSessionId|challenge/, "r/[token]": /verify|token/, "m/pass": /getMemberSession|member/i, "m/auth/link": /verifyMemberLink/,
      "api/health/route": /./, "logout/route": /destroySession|cookies/, "super-admin": /requirePlatformAdmin|platformLogin|verifyPlatform|platformNotFound/,
    };
    const unguarded = routeFiles.filter((file) => {
      const text = read(file);
      if (/staffForRoute\(/.test(text)) return false;
      const key = Object.keys(OWN_AUTH).find((k) => file.replace(/\\/g, "/").includes(k));
      return !(key && OWN_AUTH[key].test(text));
    });
    assert.deepEqual(unguarded, []);
  });
});

describe("Prefetch safety: no <Link> to a route with side effects", () => {
  it("logout, API, signed-link and device routes are reached by <a> or a form, never a prefetched <Link>", () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; });
    const offenders: string[] = [];
    for (const file of walk("src").filter((p) => p.endsWith(".tsx"))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/<Link\b[^>]*href=\{?[`"'](\/(?:logout|api\/|r\/|adms\/|m\/auth\/link|super-admin\/api\/)[^`"']*)/g)) offenders.push(`${file}: ${match[1]}`);
    }
    // Production prefetches visible links: a GET to these routes signs people out, runs exports or writes audit rows.
    assert.deepEqual(offenders, []);
  });
});

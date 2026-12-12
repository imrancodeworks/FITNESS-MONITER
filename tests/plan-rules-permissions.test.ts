import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PlanTier, Prisma } from "@prisma/client";
import { prisma } from "../src/backend/prisma";
import { applyPlanRule, DEFAULT_PLAN_CATALOG, GROWTH_PRO_FEATURES, PLAN_CATALOG, requiredPlanFor } from "../src/shared/plan-catalog";
import { savePlanRule, validatePlanRule } from "../src/backend/plan-rules";
import { mutatePlatformGym } from "../src/backend/platform-governance";
import { assertActiveMemberQuota, isFeatureEntitled, QuotaExceededError } from "../src/backend/entitlements";
import { can, parseRolePermissionOverrides, resolveCapabilities } from "../src/shared/permissions";
import { istAddDays } from "../src/shared/ist-date";

const ROLLBACK = /ROLLBACK_PLAN_RULE_FIXTURES/;
after(async () => { for (const tier of ["STARTER", "GROWTH_PRO", "ENTERPRISE"] as PlanTier[]) applyPlanRule(tier, null); await prisma.$disconnect(); });

async function makeGym(tx: Prisma.TransactionClient, tier: PlanTier, maxActiveMembers: number, maxStaffUsers: number) {
  const ends = new Date(Date.now() + 365 * 86_400_000);
  const slug = `plan-rule-${randomUUID()}`;
  return tx.gym.create({ data: { name: slug, slug, planTier: tier, subscriptionStatus: "ACTIVE", subscriptionStartsAt: new Date(Date.now() - 86_400_000), subscriptionEndsAt: ends, graceEndsAt: istAddDays(ends, 5), maxActiveMembers, maxStaffUsers } });
}

describe("Super-Admin plan rules reach every gym on the plan", () => {
  it("moves default-limit gyms, keeps negotiated limits, re-gates modules and quotas", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const admin = await tx.platformAdmin.create({ data: { email: `plan-rule-${randomUUID()}@test.local`, name: "Rule Admin", passwordHash: "x" } });
      const growthDefault = await makeGym(tx, "GROWTH_PRO", DEFAULT_PLAN_CATALOG.GROWTH_PRO.maxActiveMembers, DEFAULT_PLAN_CATALOG.GROWTH_PRO.maxStaffUsers);
      const growthCustom = await makeGym(tx, "GROWTH_PRO", 175, 4);
      const starter = await makeGym(tx, "STARTER", DEFAULT_PLAN_CATALOG.STARTER.maxActiveMembers, DEFAULT_PLAN_CATALOG.STARTER.maxStaffUsers);
      assert.equal(await isFeatureEntitled(growthDefault.id, "retention_radar", tx), true);
      assert.equal(await isFeatureEntitled(growthDefault.id, "multi_branch_hq", tx), false);

      const features = [...GROWTH_PRO_FEATURES.filter((key) => key !== "retention_radar"), "multi_branch_hq"];
      const result = await savePlanRule("GROWTH_PRO", { maxActiveMembers: 300, maxStaffUsers: 12, monthlyInr: 899, features, rateLimits: { kioskScansPerMinute: 200 }, applyToExistingGyms: true }, admin, "203.0.113.9", tx);
      assert.ok(result.membersMoved >= 1 && result.staffMoved >= 1);

      const [d, c, s] = await Promise.all([growthDefault, growthCustom, starter].map((gym) => tx.gym.findUniqueOrThrow({ where: { id: gym.id }, select: { maxActiveMembers: true, maxStaffUsers: true } })));
      assert.deepEqual(d, { maxActiveMembers: 300, maxStaffUsers: 12 }, "gym on the old default follows the new rule");
      assert.deepEqual(c, { maxActiveMembers: 175, maxStaffUsers: 4 }, "negotiated limits are never overwritten");
      assert.deepEqual(s, { maxActiveMembers: DEFAULT_PLAN_CATALOG.STARTER.maxActiveMembers, maxStaffUsers: DEFAULT_PLAN_CATALOG.STARTER.maxStaffUsers }, "other plans untouched");

      // Live catalog reflects the rule: price, throttle, modules, upgrade prompts.
      assert.equal(PLAN_CATALOG.GROWTH_PRO.monthlyInr, 899);
      assert.equal(PLAN_CATALOG.GROWTH_PRO.rateLimits.kioskScansPerMinute, 200);
      assert.equal(PLAN_CATALOG.GROWTH_PRO.rateLimits.fingerprintCheckinsPerMinute, DEFAULT_PLAN_CATALOG.GROWTH_PRO.rateLimits.fingerprintCheckinsPerMinute);
      assert.equal(requiredPlanFor("multi_branch_hq"), "GROWTH_PRO");
      assert.equal(requiredPlanFor("retention_radar"), "ENTERPRISE");
      assert.equal(await isFeatureEntitled(growthDefault.id, "retention_radar", tx), false, "removed module locks immediately");
      assert.equal(await isFeatureEntitled(growthDefault.id, "multi_branch_hq", tx), true, "added module unlocks immediately");

      // Scalability: the expanded quota is enforced exactly (+150 accepted, one more refused).
      await assertActiveMemberQuota(growthDefault.id, 300, tx);
      await assert.rejects(assertActiveMemberQuota(growthDefault.id, 301, tx), QuotaExceededError);

      const audit = await tx.platformAuditLog.findFirst({ where: { adminId: admin.id, action: "PLATFORM_PLAN_RULE_CHANGED" } });
      assert.ok(audit, "rule change is audited");
      throw new Error("ROLLBACK_PLAN_RULE_FIXTURES");
    }, { timeout: 30_000 }), ROLLBACK);
    applyPlanRule("GROWTH_PRO", null);
  });

  it("member limit: full gym is blocked, a +50 pack expands it by exactly 50", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const admin = await tx.platformAdmin.create({ data: { email: `pack-${randomUUID()}@test.local`, name: "Pack Admin", passwordHash: "x" } });
      const gym = await makeGym(tx, "STARTER", 3, 3);
      await tx.member.createMany({ data: [1, 2, 3].map((n) => ({ gymId: gym.id, memberId: `PK-${n}-${randomUUID().slice(0, 6)}`, fullName: `Pack Member ${n}`, phoneNumber: `9${String(n).padStart(9, "0")}` })) });
      await assert.rejects(assertActiveMemberQuota(gym.id, 1, tx), QuotaExceededError, "full gym refuses member #4");
      await mutatePlatformGym({ gymId: gym.id, action: "limits", maxActiveMembers: 53, maxStaffUsers: 3, note: "paid +50 pack" }, admin, null, tx);
      await assertActiveMemberQuota(gym.id, 50, tx);
      await assert.rejects(assertActiveMemberQuota(gym.id, 51, tx), QuotaExceededError, "pack adds exactly 50");
      throw new Error("ROLLBACK_PLAN_RULE_FIXTURES");
    }, { timeout: 30_000 }), ROLLBACK);
  });

  it("validates rule input", () => {
    const base = { maxActiveMembers: 10, maxStaffUsers: 2, monthlyInr: 100, features: ["leads_board"], rateLimits: {}, applyToExistingGyms: false };
    assert.throws(() => validatePlanRule({ ...base, maxActiveMembers: 0 }), /Member limit/);
    assert.throws(() => validatePlanRule({ ...base, maxStaffUsers: 1.5 }), /Staff limit/);
    assert.throws(() => validatePlanRule({ ...base, features: ["root_shell"] }), /Unknown feature/);
    assert.throws(() => validatePlanRule({ ...base, rateLimits: { kioskScansPerMinute: 1 } }), /between/);
    assert.equal(validatePlanRule({ ...base, rateLimits: { kioskScansPerMinute: 50, bogus: 9 } }).rateLimits.kioskScansPerMinute, 50);
  });
});

describe("Admin-configurable employee access", () => {
  it("applies grants and revocations only within the configurable set", () => {
    assert.deepEqual(new Set(resolveCapabilities("FRONT_DESK", null)), new Set(["desk.operate", "pt.sell", "pt.punch"]));
    const overrides = parseRolePermissionOverrides(JSON.stringify({ FRONT_DESK: { "finance.view": true, "pt.sell": false, "staff.manage": true, "settings.manage": true, "desk.operate": false }, TRAINER: { "finance.view": true, "phones.view": true }, BRANCH_MANAGER: { "settings.manage": false } }));
    const desk = resolveCapabilities("FRONT_DESK", overrides);
    assert.ok(desk.includes("finance.view"), "granted");
    assert.ok(!desk.includes("pt.sell"), "revoked");
    assert.ok(desk.includes("desk.operate"), "core role access cannot be removed");
    assert.ok(!desk.includes("staff.manage") && !desk.includes("settings.manage"), "privilege escalation is impossible");
    const trainer = resolveCapabilities("TRAINER", overrides);
    assert.ok(trainer.includes("phones.view") && !trainer.includes("finance.view"));
    assert.ok(resolveCapabilities("BRANCH_MANAGER", overrides).includes("settings.manage"), "managers are not configurable");
    assert.equal(can({ role: "FRONT_DESK", capabilities: desk }, "finance.view"), true);
    assert.equal(can("FRONT_DESK", "finance.view"), false);
    assert.equal(can("BRANCH_MANAGER", "phones.view"), true);
  });

  it("ignores malformed stored settings", () => {
    for (const raw of ["", "not json", "[]", "null", JSON.stringify({ FRONT_DESK: "yes" }), JSON.stringify({ FRONT_DESK: { "finance.view": "true" } })]) {
      assert.deepEqual(new Set(resolveCapabilities("FRONT_DESK", parseRolePermissionOverrides(raw))), new Set(["desk.operate", "pt.sell", "pt.punch"]));
    }
  });
});

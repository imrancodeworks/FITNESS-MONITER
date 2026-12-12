import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../src/backend/prisma";
import { applyFeatureSettings } from "../src/backend/feature-settings";
import { assertActiveMemberQuota, QuotaExceededError } from "../src/backend/entitlements";
import { guardFeatureForApi } from "../src/backend/feature-flags";
import { ENTERPRISE_FEATURES, FEATURE_FLAGS, GROWTH_PRO_FEATURES } from "../src/shared/plan-catalog";
import { importMembersInTransaction } from "../src/backend/member-import";
import { assertStaffChangeWithinQuota } from "../src/backend/staff-quota";
import { istAddDays } from "../src/shared/ist-date";

const rollback = /ROLLBACK_THREE_LAYER_LOCKDOWN_FIXTURES/;
const FORBIDDEN = "profit_loss_erp,retention_radar,micro_pos,phone_masking,audit_log_viewer,cash_drawer_close,slot_booking".split(",");

async function makeGym(tx: Prisma.TransactionClient, slug: string, tier: "STARTER" | "GROWTH_PRO" | "ENTERPRISE" = "STARTER", status: "ACTIVE" | "SUSPENDED" = "ACTIVE", overrides: object = {}) {
  const starts = new Date(Date.now() - 86_400_000);
  const ends = new Date(Date.now() + 365 * 86_400_000);
  return tx.gym.create({ data: { name: slug, slug, planTier: tier, subscriptionStatus: status, subscriptionStartsAt: starts, subscriptionEndsAt: ends, graceEndsAt: istAddDays(ends, 5), maxActiveMembers: tier === "STARTER" ? 50 : tier === "GROWTH_PRO" ? 150 : 500, maxStaffUsers: tier === "STARTER" ? 3 : tier === "GROWTH_PRO" ? 10 : 25, featureOverridesJson: overrides } });
}

describe("Step 5 three-layer lockdown and transactional quotas", () => {
  it("blocks all 18 paid modules by tier, keeps one feature override narrow, and rejects suspended tiers", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const suffix = randomUUID();
      const starter = await makeGym(tx, `s5-matrix-starter-${suffix}`, "STARTER");
      const growth = await makeGym(tx, `s5-matrix-growth-${suffix}`, "GROWTH_PRO");
      const enterprise = await makeGym(tx, `s5-matrix-enterprise-${suffix}`, "ENTERPRISE");
      const suspended = await makeGym(tx, `s5-matrix-suspended-${suffix}`, "ENTERPRISE", "SUSPENDED");
      await tx.setting.createMany({ data: [starter, growth, enterprise, suspended].flatMap((gym) => FEATURE_FLAGS.map((key) => ({ gymId: gym.id, key, value: "true" }))) });
      for (const key of FEATURE_FLAGS.filter((key) => key !== "leads_board")) assert.equal((await guardFeatureForApi(starter.id, key, tx))?.status, 403, `Starter must lock ${key}`);
      for (const key of ENTERPRISE_FEATURES) assert.equal((await guardFeatureForApi(growth.id, key, tx))?.status, 403, `Growth Pro must lock ${key}`);
      for (const key of GROWTH_PRO_FEATURES) assert.equal(await guardFeatureForApi(enterprise.id, key, tx), null, `Enterprise operational flags were enabled in the fixture: ${key}`);
      for (const key of FEATURE_FLAGS) assert.equal((await guardFeatureForApi(suspended.id, key, tx))?.status, 403, `Suspended tier must lock ${key}`);

      const override = await makeGym(tx, `s5-matrix-override-${suffix}`, "STARTER", "ACTIVE", { profit_loss_erp: true });
      await tx.setting.createMany({ data: FEATURE_FLAGS.map((key) => ({ gymId: override.id, key, value: "true" })) });
      assert.equal(await guardFeatureForApi(override.id, "profit_loss_erp", tx), null);
      for (const key of FEATURE_FLAGS.filter((key) => key !== "profit_loss_erp" && key !== "leads_board")) assert.equal((await guardFeatureForApi(override.id, key, tx))?.status, 403, `override leaked into ${key}`);
      throw new Error("ROLLBACK_THREE_LAYER_LOCKDOWN_FIXTURES");
    }), rollback);
  });

  it("persists an audit-only rejection for forged Starter and Growth Pro Settings payloads", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const suffix = randomUUID();
      const starter = await makeGym(tx, `s5-settings-starter-${suffix}`, "STARTER");
      const growth = await makeGym(tx, `s5-settings-growth-${suffix}`, "GROWTH_PRO");
      const user = await tx.user.create({ data: { gymId: starter.id, name: "Settings Actor", email: `s5-settings-${suffix}@example.invalid`, password: "test-only", role: "BRANCH_MANAGER" } });
      const actors = [starter, growth].map((gym) => ({ id: gym.id, userId: user.id, role: "BRANCH_MANAGER" as const }));
      await tx.setting.createMany({ data: [starter, growth].flatMap((gym) => FEATURE_FLAGS.map((key) => ({ gymId: gym.id, key, value: "false" }))) });
      const starterForm = new FormData(); for (const key of FORBIDDEN) starterForm.set(key === "phone_masking" ? "mask_member_phones_for_staff" : key, "true");
      await assert.rejects(applyFeatureSettings(actors[0]!, starter.id, starterForm, tx), /UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT/);
      const growthForm = new FormData(); for (const key of ENTERPRISE_FEATURES) growthForm.set(key, "true");
      await assert.rejects(applyFeatureSettings(actors[1]!, growth.id, growthForm, tx), /UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT/);
      for (const gym of [starter, growth]) {
        const values = await tx.setting.findMany({ where: { gymId: gym.id }, select: { key: true, value: true } });
        assert.ok(values.every((row) => row.value === "false"), `${gym.name} flags changed after a forged payload`);
        assert.equal(await tx.auditLog.count({ where: { gymId: gym.id, action: "UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT" } }), 1);
      }
      const attempt = await tx.auditLog.findFirstOrThrow({ where: { gymId: starter.id, action: "UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT" }, select: { details: true } });
      assert.ok(String(attempt.details).includes("slot_booking"));
      throw new Error("ROLLBACK_THREE_LAYER_LOCKDOWN_FIXTURES");
    }), rollback);
  });

  it("applies member import, direct member, lead conversion, staff create/reactivate quota checks atomically", async () => {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const suffix = randomUUID();
      const starter = await makeGym(tx, `s5-quota-starter-${suffix}`, "STARTER");
      const growth = await makeGym(tx, `s5-quota-growth-${suffix}`, "GROWTH_PRO");
      const enterprise = await makeGym(tx, `s5-quota-enterprise-${suffix}`, "ENTERPRISE");
      const manager = await tx.user.create({ data: { gymId: starter.id, name: "Quota Manager", email: `s5-quota-${suffix}@example.invalid`, password: "test-only", role: "BRANCH_MANAGER" } });
      await tx.membershipPlan.create({ data: { gymId: starter.id, name: "Monthly", durationMonths: 1, fee: 1500 } });
      const plan = await tx.membershipPlan.findFirstOrThrow({ where: { gymId: starter.id }, select: { id: true } });
      const members = (gymId: string, count: number, prefix: string) => Array.from({ length: count }, (_, i) => ({ gymId, memberId: `${prefix}${i}`, fullName: `Quota Member ${i}`, phoneNumber: `9${String(i).padStart(9, "0")}` }));
      await tx.member.createMany({ data: members(starter.id, 50, "S") });
      await tx.member.createMany({ data: members(growth.id, 150, "G") });
      const lead = await tx.lead.create({ data: { gymId: starter.id, name: "Quota Lead", phone: "+919800001001", source: "WALK_IN" } });

      // The same transaction guard used in the single-member / lead-conversion action runs before either write.
      await assert.rejects((async () => { await assertActiveMemberQuota(starter.id, 1, tx); await tx.member.create({ data: { gymId: starter.id, memberId: "S251", fullName: "Denied Single Member", phoneNumber: "919900000251" } }); })(), QuotaExceededError);
      await assert.rejects((async () => { await assertActiveMemberQuota(starter.id, 1, tx); await tx.member.create({ data: { gymId: starter.id, memberId: "S252", fullName: "Denied Lead Member", phoneNumber: "919900000252" } }); await tx.lead.update({ where: { id: lead.id }, data: { status: "WON" } }); })(), QuotaExceededError);
      const row = { row: 2, fullName: "Denied Import", phoneNumber: "919900000253", gender: "UNSPECIFIED" as const, planId: plan.id, planName: "Monthly", startDate: new Date(), expiryDate: istAddDays(new Date(), 30), amountPaid: 0, pendingBalance: 1500, biometricId: null };
      await assert.rejects(importMembersInTransaction(tx, starter.id, { userId: manager.id, role: "BRANCH_MANAGER" }, [row]), QuotaExceededError);
      assert.equal(await tx.member.count({ where: { gymId: starter.id } }), 50);
      assert.equal((await tx.lead.findUniqueOrThrow({ where: { id: lead.id }, select: { status: true, convertedMemberId: true } })).convertedMemberId, null);
      await assert.rejects((async () => { await assertActiveMemberQuota(growth.id, 1, tx); await tx.member.create({ data: { gymId: growth.id, memberId: "G601", fullName: "Growth 601", phoneNumber: "91880000601" } }); })(), QuotaExceededError);
      assert.equal(await tx.member.count({ where: { gymId: growth.id } }), 150);

      await tx.user.createMany({ data: Array.from({ length: 3 }, (_, i) => ({ gymId: starter.id, name: `Starter Staff ${i}`, email: `s5-staff-${i}-${suffix}@example.invalid`, password: "test-only", role: "FRONT_DESK" as const })) });
      const inactive = await tx.user.create({ data: { gymId: starter.id, name: "Inactive Staff", email: `s5-inactive-${suffix}@example.invalid`, password: "test-only", role: "FRONT_DESK", isActive: false } });
      await assert.rejects((async () => { await assertStaffChangeWithinQuota(tx, { gymId: starter.id, role: "FRONT_DESK", willBeActive: true }); await tx.user.create({ data: { gymId: starter.id, name: "Staff 4", email: `s5-staff-4-${suffix}@example.invalid`, password: "test-only", role: "FRONT_DESK" } }); })(), QuotaExceededError);
      await assert.rejects((async () => { await assertStaffChangeWithinQuota(tx, { gymId: starter.id, role: inactive.role, wasActive: false, willBeActive: true }); await tx.user.update({ where: { id: inactive.id }, data: { isActive: true } }); })(), QuotaExceededError);
      assert.equal((await tx.user.findUniqueOrThrow({ where: { id: inactive.id }, select: { isActive: true } })).isActive, false);

      await tx.user.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ gymId: growth.id, name: `Growth Staff ${i}`, email: `s5-growth-staff-${i}-${suffix}@example.invalid`, password: "test-only", role: "FRONT_DESK" as const })) });
      await assert.rejects(assertStaffChangeWithinQuota(tx, { gymId: growth.id, role: "FRONT_DESK", willBeActive: true }), QuotaExceededError);
      await assert.doesNotReject(assertStaffChangeWithinQuota(tx, { gymId: enterprise.id, role: "FRONT_DESK", willBeActive: true }));
      await tx.member.create({ data: { gymId: enterprise.id, memberId: "E001", fullName: "Unlimited Enterprise", phoneNumber: "919700000001" } });
      await tx.user.create({ data: { gymId: enterprise.id, name: "Enterprise Staff", email: `s5-enterprise-${suffix}@example.invalid`, password: "test-only", role: "FRONT_DESK" } });
      throw new Error("ROLLBACK_THREE_LAYER_LOCKDOWN_FIXTURES");
    }), rollback);
  });
});

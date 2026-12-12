import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/backend/prisma";
import { assertActiveMemberQuota, assertStaffQuota, QuotaExceededError, subscriptionStatusAt } from "../src/backend/entitlements";
import { resolveEntitledFeatures } from "../src/shared/plan-catalog";
import { istAddDays } from "../src/shared/ist-date";

describe("Step 1 SaaS entitlements core", () => {
  it("enforces the canonical tier boundaries and one-feature override", () => {
    const starter = resolveEntitledFeatures("STARTER", {});
    assert.deepEqual(Object.entries(starter).filter(([, enabled]) => enabled).map(([key]) => key), ["leads_board"]);
    const pro = resolveEntitledFeatures("GROWTH_PRO", {});
    assert.equal(pro.profit_loss_erp, true); assert.equal(pro.slot_booking, false);
    const enterprise = resolveEntitledFeatures("ENTERPRISE", {});
    assert.equal(enterprise.slot_booking, true); assert.equal(enterprise.audit_log_viewer, true);
    const addOn = resolveEntitledFeatures("STARTER", { profit_loss_erp: true, unknown: true, slot_booking: "true" });
    assert.equal(addOn.profit_loss_erp, true); assert.equal(addOn.slot_booking, false); assert.equal((addOn as Record<string, boolean>).unknown, undefined);
  });

  it("computes trial, grace and suspended boundaries using IST calendar arithmetic", () => {
    const starts = new Date("2026-12-01T00:00:00+05:30");
    const ends = new Date("2026-12-10T23:59:59.999+05:30");
    const base = { subscriptionStartsAt: starts, subscriptionEndsAt: ends, graceEndsAt: istAddDays(ends, 5) };
    assert.equal(subscriptionStatusAt({ ...base, subscriptionStatus: "TRIAL" }, new Date("2026-12-10T12:00:00+05:30")), "TRIAL");
    assert.equal(subscriptionStatusAt({ ...base, subscriptionStatus: "ACTIVE" }, istAddDays(ends, 2)), "GRACE");
    assert.equal(subscriptionStatusAt({ ...base, subscriptionStatus: "GRACE" }, istAddDays(ends, 6)), "SUSPENDED");
    assert.equal(subscriptionStatusAt({ ...base, subscriptionStatus: "SUSPENDED" }, new Date("2026-12-02T00:00:00+05:30")), "SUSPENDED");
  });

  it("blocks UPDATE and DELETE at the PlatformAuditLog database boundary", async () => {
    const admin = await prisma.platformAdmin.create({ data: { email: `audit-${randomUUID()}@example.invalid`, name: "Audit test", passwordHash: "not-a-login" } });
    const id = randomUUID();
    await assert.rejects(prisma.$transaction(async (tx) => {
      await tx.platformAuditLog.create({ data: { id, adminId: admin.id, actorEmail: admin.email, action: "TEST_IMMUTABLE" } });
      await tx.platformAuditLog.update({ where: { id }, data: { action: "MUTATED" } });
    }), /append-only/i);
    await assert.rejects(prisma.$transaction(async (tx) => {
      await tx.platformAuditLog.create({ data: { id, adminId: admin.id, actorEmail: admin.email, action: "TEST_IMMUTABLE" } });
      await tx.platformAuditLog.delete({ where: { id } });
    }), /append-only/i);
    await prisma.platformAdmin.delete({ where: { id: admin.id } });
  });

  it("enforces the Starter/Growth member quota boundaries and caps Enterprise at its own limit and honours Super-Admin overrides", async () => {
    const id = randomUUID();
    await assert.rejects(prisma.$transaction(async (tx) => {
      const starter = await tx.gym.create({ data: { name: "Starter quota", slug: `q-s-${id}`, planTier: "STARTER", maxActiveMembers: 50, maxStaffUsers: 3 } });
      await tx.member.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ gymId: starter.id, memberId: `S${i}`, fullName: `Starter ${i}`, phoneNumber: `9${String(i).padStart(9, "0")}` })) });
      await assert.rejects(assertActiveMemberQuota(starter.id, 1, tx), QuotaExceededError);
      const growth = await tx.gym.create({ data: { name: "Growth quota", slug: `q-g-${id}`, planTier: "GROWTH_PRO", maxActiveMembers: 150, maxStaffUsers: 10 } });
      await tx.member.createMany({ data: Array.from({ length: 150 }, (_, i) => ({ gymId: growth.id, memberId: `G${i}`, fullName: `Growth ${i}`, phoneNumber: `8${String(i).padStart(9, "0")}` })) });
      await assert.rejects(assertActiveMemberQuota(growth.id, 1, tx), QuotaExceededError);
      const enterprise = await tx.gym.create({ data: { name: "Enterprise quota", slug: `q-e-${id}`, planTier: "ENTERPRISE", maxActiveMembers: null, maxStaffUsers: null } });
      // A missing stored limit falls back to the plan default (500) - it is never "unlimited".
      await tx.member.createMany({ data: Array.from({ length: 500 }, (_, i) => ({ gymId: enterprise.id, memberId: `E${i}`, fullName: `Enterprise ${i}`, phoneNumber: `7${String(i).padStart(9, "0")}` })) });
      await assert.rejects(assertActiveMemberQuota(enterprise.id, 1, tx), QuotaExceededError);
      // Super-Admin raises this gym's limit (e.g. paid add-on pack) and the very next add succeeds.
      await tx.gym.update({ where: { id: enterprise.id }, data: { maxActiveMembers: 600 } });
      await assert.doesNotReject(assertActiveMemberQuota(enterprise.id, 100, tx));
      await assert.rejects(assertActiveMemberQuota(enterprise.id, 101, tx), QuotaExceededError);
      // ...and lowering a Starter gym's limit below its usage blocks further adds immediately.
      await tx.gym.update({ where: { id: starter.id }, data: { maxActiveMembers: 10 } });
      await assert.rejects(assertActiveMemberQuota(starter.id, 1, tx), QuotaExceededError);
      throw new Error("ROLLBACK_ENTITLEMENTS_QUOTA_FIXTURE");
    }), /ROLLBACK_ENTITLEMENTS_QUOTA_FIXTURE/);
  });

  it("enforces the Starter/Growth staff quota boundaries and caps Enterprise at 25 by default", async () => {
    const id = randomUUID();
    await assert.rejects(prisma.$transaction(async (tx) => {
      const starter = await tx.gym.create({ data: { name: "Starter staff quota", slug: `qs-s-${id}`, planTier: "STARTER", maxStaffUsers: 3 } });
      await tx.user.createMany({ data: Array.from({ length: 3 }, (_, i) => ({ gymId: starter.id, name: `Starter staff ${i}`, email: `staff-${i}-${id}@example.invalid`, password: "not-a-login", role: "FRONT_DESK" as const })) });
      await assert.rejects(assertStaffQuota(starter.id, 1, tx), QuotaExceededError);
      const growth = await tx.gym.create({ data: { name: "Growth staff quota", slug: `qs-g-${id}`, planTier: "GROWTH_PRO", maxStaffUsers: 10 } });
      await tx.user.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ gymId: growth.id, name: `Growth staff ${i}`, email: `growth-staff-${i}-${id}@example.invalid`, password: "not-a-login", role: "FRONT_DESK" as const })) });
      await assert.rejects(assertStaffQuota(growth.id, 1, tx), QuotaExceededError);
      const enterprise = await tx.gym.create({ data: { name: "Enterprise staff quota", slug: `qs-e-${id}`, planTier: "ENTERPRISE", maxStaffUsers: null } });
      await tx.user.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ gymId: enterprise.id, name: `Ent staff ${i}`, email: `ent-staff-${i}-${id}@example.invalid`, password: "not-a-login", role: "FRONT_DESK" as const })) });
      await assert.rejects(assertStaffQuota(enterprise.id, 1, tx), QuotaExceededError);
      throw new Error("ROLLBACK_ENTITLEMENTS_STAFF_FIXTURE");
    }), /ROLLBACK_ENTITLEMENTS_STAFF_FIXTURE/);
  });
});

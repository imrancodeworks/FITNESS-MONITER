import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { assertActiveMemberQuota, assertStaffQuota, QuotaExceededError, subscriptionStatusAt } from "../src/lib/entitlements";
import { resolveEntitledFeatures } from "../src/lib/plan-catalog";
import { istAddDays } from "../src/lib/ist-date";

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

  it("enforces the Starter/Growth member quota boundaries and leaves Enterprise unlimited", async () => {
    const id = randomUUID();
    await assert.rejects(prisma.$transaction(async (tx) => {
      const starter = await tx.gym.create({ data: { name: "Starter quota", slug: `q-s-${id}`, planTier: "STARTER", maxActiveMembers: 250, maxStaffUsers: 3 } });
      await tx.member.createMany({ data: Array.from({ length: 250 }, (_, i) => ({ gymId: starter.id, memberId: `S${i}`, fullName: `Starter ${i}`, phoneNumber: `9${String(i).padStart(9, "0")}` })) });
      await assert.rejects(assertActiveMemberQuota(starter.id, 1, tx), QuotaExceededError);
      const growth = await tx.gym.create({ data: { name: "Growth quota", slug: `q-g-${id}`, planTier: "GROWTH_PRO", maxActiveMembers: 600, maxStaffUsers: 10 } });
      await tx.member.createMany({ data: Array.from({ length: 600 }, (_, i) => ({ gymId: growth.id, memberId: `G${i}`, fullName: `Growth ${i}`, phoneNumber: `8${String(i).padStart(9, "0")}` })) });
      await assert.rejects(assertActiveMemberQuota(growth.id, 1, tx), QuotaExceededError);
      const enterprise = await tx.gym.create({ data: { name: "Enterprise quota", slug: `q-e-${id}`, planTier: "ENTERPRISE", maxActiveMembers: null, maxStaffUsers: null } });
      await assert.doesNotReject(assertActiveMemberQuota(enterprise.id, 1, tx));
      throw new Error("ROLLBACK_ENTITLEMENTS_QUOTA_FIXTURE");
    }), /ROLLBACK_ENTITLEMENTS_QUOTA_FIXTURE/);
  });

  it("enforces the Starter/Growth staff quota boundaries and leaves Enterprise unlimited", async () => {
    const id = randomUUID();
    await assert.rejects(prisma.$transaction(async (tx) => {
      const starter = await tx.gym.create({ data: { name: "Starter staff quota", slug: `qs-s-${id}`, planTier: "STARTER", maxStaffUsers: 3 } });
      await tx.user.createMany({ data: Array.from({ length: 3 }, (_, i) => ({ gymId: starter.id, name: `Starter staff ${i}`, email: `staff-${i}-${id}@example.invalid`, password: "not-a-login", role: "FRONT_DESK" as const })) });
      await assert.rejects(assertStaffQuota(starter.id, 1, tx), QuotaExceededError);
      const growth = await tx.gym.create({ data: { name: "Growth staff quota", slug: `qs-g-${id}`, planTier: "GROWTH_PRO", maxStaffUsers: 10 } });
      await tx.user.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ gymId: growth.id, name: `Growth staff ${i}`, email: `growth-staff-${i}-${id}@example.invalid`, password: "not-a-login", role: "FRONT_DESK" as const })) });
      await assert.rejects(assertStaffQuota(growth.id, 1, tx), QuotaExceededError);
      const enterprise = await tx.gym.create({ data: { name: "Enterprise staff quota", slug: `qs-e-${id}`, planTier: "ENTERPRISE", maxStaffUsers: null } });
      await assert.doesNotReject(assertStaffQuota(enterprise.id, 1, tx));
      throw new Error("ROLLBACK_ENTITLEMENTS_STAFF_FIXTURE");
    }), /ROLLBACK_ENTITLEMENTS_STAFF_FIXTURE/);
  });
});

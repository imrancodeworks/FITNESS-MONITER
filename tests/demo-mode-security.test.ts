import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { resetDemoGymSandbox, switchDemoGymTier, launchDemoRolePreview, DemoSandboxError } from "../src/lib/demo-sandbox";
import { decrypt } from "../src/lib/session";
import { getPlatformOverview } from "../src/lib/platform-governance";
import { FEATURE_FLAGS, defaultFeatureSettings, PLAN_CATALOG } from "../src/lib/plan-catalog";

describe("Super-admin demo sandbox safety", () => {
  it("rejects live tenants, resets repeatedly with immutable audit history, switches tiers, and issues short role sessions", async () => {
    // A non-login test principal keeps the suite self-contained; TOTP remains
    // disabled, and its append-only test audit rows retain the FK safely.
    const actorRow = await prisma.platformAdmin.upsert({
      where: { email: "step4-security-test@aimrix.invalid" },
      create: { email: "step4-security-test@aimrix.invalid", name: "Step 4 Security Test", passwordHash: "not-a-login-hash", isActive: true, totpEnabled: false },
      update: { isActive: true, totpEnabled: false },
      select: { id: true, email: true, name: true },
    });
    const actor = { id: actorRow.id, email: actorRow.email, name: actorRow.name };
    await prisma.rateLimit.deleteMany({ where: { key: `demo:reset:${actor.id}` } });
    const realGym = await prisma.gym.findFirst({ where: { isDemo: false }, select: { id: true, planTier: true, subscriptionStatus: true, maxActiveMembers: true, maxStaffUsers: true } });
    assert.ok(realGym, "a non-demo gym is required for the safety-lock checks");
    const realBefore = { ...realGym };
    await assert.rejects(resetDemoGymSandbox(actor, null, realGym.id), (error: unknown) => error instanceof DemoSandboxError && error.status === 403 && error.message === "FORBIDDEN");
    await assert.rejects(switchDemoGymTier(realGym.id, "STARTER", actor, null), (error: unknown) => error instanceof DemoSandboxError && error.status === 403);
    await assert.rejects(launchDemoRolePreview(realGym.id, "BRANCH_MANAGER", actor, null), (error: unknown) => error instanceof DemoSandboxError && error.status === 403);
    assert.deepEqual(await prisma.gym.findUniqueOrThrow({ where: { id: realGym.id }, select: { id: true, planTier: true, subscriptionStatus: true, maxActiveMembers: true, maxStaffUsers: true } }), realBefore);

    const overviewBefore = await getPlatformOverview();
    const first = await resetDemoGymSandbox(actor, "127.0.0.1");
    const demoId = first.gymId;
    const demoMember = await prisma.member.findFirstOrThrow({ where: { gymId: demoId }, select: { id: true } });
    const history = await prisma.auditLog.create({ data: { gymId: demoId, memberId: demoMember.id, action: "STEP4_AUDIT_RETENTION_PROBE", entity: "Member", entityId: demoMember.id } });
    await resetDemoGymSandbox(actor, "127.0.0.1", demoId);
    assert.ok(await prisma.auditLog.findUnique({ where: { id: history.id } }), "reset must retain append-only audit rows and referenced members");
    const resetAudits = await prisma.platformAuditLog.count({ where: { targetGymId: demoId, action: "DEMO_SANDBOX_RESET" } });
    assert.ok(resetAudits >= 2);

    for (const tier of ["STARTER", "GROWTH_PRO", "ENTERPRISE"] as const) {
      const switched = await switchDemoGymTier(demoId, tier, actor, "127.0.0.1");
      assert.equal(switched.planTier, tier);
      assert.equal(switched.maxActiveMembers, PLAN_CATALOG[tier].maxActiveMembers);
      assert.equal(switched.maxStaffUsers, PLAN_CATALOG[tier].maxStaffUsers);
      const settings = await prisma.setting.findMany({ where: { gymId: demoId, key: { in: [...FEATURE_FLAGS] } }, select: { key: true, value: true } });
      const defaults = defaultFeatureSettings(tier);
      for (const setting of settings) assert.equal(setting.value, String(defaults[setting.key as keyof typeof defaults]));
    }
    await switchDemoGymTier(demoId, "ENTERPRISE", actor, "127.0.0.1");
    const launched = await launchDemoRolePreview(demoId, "BRANCH_MANAGER", actor, "127.0.0.1");
    const session = await decrypt(launched.token);
    assert.equal(session.isDemoPreview, true);
    assert.equal(session.role, "BRANCH_MANAGER");
    assert.ok(new Date(session.expires).getTime() - Date.now() <= 30 * 60 * 1000);
    assert.equal(launched.destination, "/");
    assert.ok(await prisma.platformAuditLog.findFirst({ where: { targetGymId: demoId, action: "DEMO_ROLE_PREVIEW_LAUNCHED" } }));
    const overviewAfter = await getPlatformOverview();
    assert.deepEqual({ totalGyms: overviewAfter.totalGyms, active: overviewAfter.active, trial: overviewAfter.trial, grace: overviewAfter.grace, suspended: overviewAfter.suspended, monthlyRecurringRevenue: overviewAfter.monthlyRecurringRevenue }, { totalGyms: overviewBefore.totalGyms, active: overviewBefore.active, trial: overviewBefore.trial, grace: overviewBefore.grace, suspended: overviewBefore.suspended, monthlyRecurringRevenue: overviewBefore.monthlyRecurringRevenue });
    const [north, south] = await prisma.gym.findMany({ where: { slug: { in: ["aimrix-thiruvanmiyur-aimrix", "aimrix-koramangala-defaul"] } }, select: { slug: true, planTier: true, subscriptionStatus: true, isDemo: true } });
    assert.equal(north?.planTier, "ENTERPRISE"); assert.equal(north?.subscriptionStatus, "ACTIVE"); assert.equal(north?.isDemo, false);
    assert.equal(south?.planTier, "ENTERPRISE"); assert.equal(south?.subscriptionStatus, "ACTIVE"); assert.equal(south?.isDemo, false);
  });
});

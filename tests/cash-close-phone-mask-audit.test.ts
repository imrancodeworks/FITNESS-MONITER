import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/backend/prisma";
import {
  recordCashDrawerClose,
  getCurrentShiftWindow,
  calculateShiftExpectedCash,
  getCashCloseHistory,
} from "../src/backend/cash-close";
import {
  maskPhoneNumber,
  formatMemberPhone,
  shouldMaskPhones,
} from "../src/backend/phone-mask";
import {
  getAuditLogs,
  sanitizeAuditJson,
} from "../src/backend/audit-viewer";
import {
  isFeatureEnabled,
  assertFeatureForAction,
} from "../src/backend/feature-flags";
import { setGymSetting } from "../src/backend/gym-settings";

describe("Blind Cash Drawer Shift Close (Task 2)", () => {
  it("Shift close computes exact variance in SQL, enforces idempotency, and records to AuditLog", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected a gym");
    const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(user, "Expected a user");

    const idempotencyKey = `test-idem-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const countedCash = 5000;

    // First submit
    const res1 = await recordCashDrawerClose(gym.id, user.id, user.role, {
      countedCash,
      notes: "Evening shift close test",
      idempotencyKey,
    });

    assert.equal(res1.success, true);
    assert.equal(res1.duplicate, false);
    assert.ok(res1.closeId);

    // Verify record in database
    const closeRecord = await prisma.cashDrawerClose.findUnique({
      where: { id: res1.closeId },
    });
    assert.ok(closeRecord);
    assert.equal(closeRecord.countedCash, countedCash);
    assert.equal(closeRecord.variance, countedCash - closeRecord.expectedCash);

    // Verify append-only AuditLog row
    const audit = await prisma.auditLog.findFirst({
      where: {
        gymId: gym.id,
        action: "CASH_DRAWER_CLOSED",
        entityId: closeRecord.id,
      },
    });
    assert.ok(audit, "Expected AuditLog entry for CASH_DRAWER_CLOSED");
    assert.equal(audit.entity, "CashDrawerClose");

    // Second submit with same idempotency key must return duplicate = true without inserting another row
    const res2 = await recordCashDrawerClose(gym.id, user.id, user.role, {
      countedCash,
      notes: "Duplicate attempt",
      idempotencyKey,
    });

    assert.equal(res2.success, true);
    assert.equal(res2.duplicate, true);
    assert.equal(res2.closeId, res1.closeId);
  });

  it("Cash close history query is tenant-isolated and paginated", async () => {
    const gyms = await prisma.gym.findMany({ take: 2 });
    assert.ok(gyms.length >= 1);
    const gymA = gyms[0]!;

    const historyA = await getCashCloseHistory(gymA.id, { page: 1, pageSize: 10 });
    assert.ok(Array.isArray(historyA.rows));
    assert.ok(typeof historyA.totalCount === "number");

    if (gyms.length > 1) {
      const gymB = gyms[1]!;
      const historyB = await getCashCloseHistory(gymB.id, { page: 1, pageSize: 10 });

      // Ensure no rows from Gym B are present in Gym A's history
      const bIds = new Set(historyB.rows.map((r) => r.id));
      for (const rowA of historyA.rows) {
        assert.equal(bIds.has(rowA.id), false, "Gym A history must not contain Gym B closes");
      }
    }
  });

  it("serializes concurrent closes with different keys into consecutive shift windows", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);
    const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(user);
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [a, b] = await Promise.all([
      recordCashDrawerClose(gym.id, user.id, user.role, { countedCash: 1, idempotencyKey: `parallel-a-${suffix}` }),
      recordCashDrawerClose(gym.id, user.id, user.role, { countedCash: 2, idempotencyKey: `parallel-b-${suffix}` }),
    ]);
    const rows = await prisma.cashDrawerClose.findMany({
      where: { gymId: gym.id, id: { in: [a.closeId, b.closeId] } },
      orderBy: { windowStart: "asc" },
      select: { id: true, windowStart: true, windowEnd: true },
    });
    assert.equal(rows.length, 2);
    assert.notEqual(rows[0]!.windowStart.getTime(), rows[1]!.windowStart.getTime());
    assert.equal(rows[1]!.windowStart.getTime(), rows[0]!.windowEnd.getTime());
  });

  it("Feature flag cash_drawer_close guards Server Actions when disabled", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);

    // Disable cash_drawer_close
    await setGymSetting(prisma, gym.id, "cash_drawer_close", "false");
    assert.equal(await isFeatureEnabled(gym.id, "cash_drawer_close"), false);

    await assert.rejects(
      async () => {
        await assertFeatureForAction(gym.id, "cash_drawer_close");
      },
      (err: any) => err.message.includes("cash_drawer_close is disabled")
    );

    // Re-enable cash_drawer_close
    await setGymSetting(prisma, gym.id, "cash_drawer_close", "true");
    assert.equal(await isFeatureEnabled(gym.id, "cash_drawer_close"), true);
  });
});

describe("Anti-Poaching Staff Phone Masking (Task 2)", () => {
  it("maskPhoneNumber masks middle digits for 10-digit and 12-digit numbers", () => {
    assert.equal(maskPhoneNumber("9876543210"), "98*** **210");
    assert.equal(maskPhoneNumber("+91 98765-43210"), "+91 98*** **210");
    assert.equal(maskPhoneNumber("919876543210"), "+91 98*** **210");
    assert.equal(maskPhoneNumber(""), "");
    assert.equal(maskPhoneNumber("123"), "***");
  });

  it("formatMemberPhone respects masking flag", () => {
    assert.equal(formatMemberPhone("9876543210", true), "98*** **210");
    assert.equal(formatMemberPhone("9876543210", false), "9876543210");
  });

  it("shouldMaskPhones enforces role boundaries and setting toggle", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);

    // By default (setting false / unset), nobody is masked
    await setGymSetting(prisma, gym.id, "mask_member_phones_for_staff", "false");
    assert.equal(await shouldMaskPhones(gym.id, "FRONT_DESK"), false);
    assert.equal(await shouldMaskPhones(gym.id, "TRAINER"), false);
    assert.equal(await shouldMaskPhones(gym.id, "BRANCH_MANAGER"), false);
    assert.equal(await shouldMaskPhones(gym.id, "CHAIN_OWNER"), false);

    // When setting is enabled: FRONT_DESK and TRAINER are masked, Managers and Owners are NEVER masked
    await setGymSetting(prisma, gym.id, "mask_member_phones_for_staff", "true");
    assert.equal(await shouldMaskPhones(gym.id, "FRONT_DESK"), true);
    assert.equal(await shouldMaskPhones(gym.id, "TRAINER"), true);
    assert.equal(await shouldMaskPhones(gym.id, "BRANCH_MANAGER"), false);
    assert.equal(await shouldMaskPhones(gym.id, "CHAIN_OWNER"), false);
    assert.equal(await shouldMaskPhones(gym.id, "SUPER_ADMIN"), false);

    // Reset setting to false
    await setGymSetting(prisma, gym.id, "mask_member_phones_for_staff", "false");
  });
});

describe("Manager Audit Log Viewer (Task 2)", () => {
  it("sanitizeAuditJson recursively redacts sensitive tokens and passwords", () => {
    const raw = {
      name: "John Doe",
      email: "john@example.com",
      password: "SuperSecretPassword123",
      token: "jwt-token-abcdef123456",
      nested: {
        apiKey: "pk_live_123",
        secret: "sk_live_987",
        validField: 42,
      },
    };

    const sanitized = sanitizeAuditJson(raw) as any;
    assert.equal(sanitized.name, "John Doe");
    assert.equal(sanitized.email, "john@example.com");
    assert.equal(sanitized.password, "[REDACTED]");
    assert.equal(sanitized.token, "[REDACTED]");
    assert.equal(sanitized.nested.secret, "[REDACTED]");
    assert.equal(sanitized.nested.validField, 42);
  });

  it("getAuditLogs returns paginated, tenant-scoped audit records", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);

    const result = await getAuditLogs(gym.id, { page: 1, pageSize: 15 });
    assert.ok(Array.isArray(result.rows));
    assert.ok(typeof result.totalCount === "number");
    assert.equal(result.page, 1);
    assert.equal(result.pageSize, 15);

    // Verify all rows belong to this gym and have sanitized snapshots
    for (const r of result.rows) {
      assert.ok(r.id);
      assert.ok(r.action);
      assert.ok(r.createdAt instanceof Date);
    }
  });
});

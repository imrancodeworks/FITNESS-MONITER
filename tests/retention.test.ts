import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/backend/prisma";
import {
  getMoneyLostSummary,
  getAbsentActiveMembers,
  getDormantMembers,
  buildWhatsAppLink,
  getRetentionTemplates,
  DEFAULT_TEMPLATES,
} from "../src/backend/retention";
import {
  isFeatureEnabled,
  assertFeatureForAction,
} from "../src/backend/feature-flags";
import { setGymSetting } from "../src/backend/gym-settings";
import { istStartOfDay } from "../src/shared/ist-date";
import { writeAudit } from "../src/backend/audit";

describe("Retention & Revenue-Leak Command Center (Task 1)", () => {
  it("buildWhatsAppLink formats valid Indian numbers with template variables and handles invalid numbers", () => {
    // Standard 10-digit mobile
    const link1 = buildWhatsAppLink(
      "9876543210",
      "Hi {name}, you missed {days} days at {gym_name}!",
      { name: "Rahul", gymName: "A1 Fitness", days: 4 }
    );
    assert.ok(link1);
    assert.ok(link1.startsWith("https://wa.me/919876543210?text="));
    assert.ok(link1.includes(encodeURIComponent("Rahul")));
    assert.ok(link1.includes(encodeURIComponent("A1 Fitness")));
    assert.ok(link1.includes("4"));

    // Phone with spaces, dashes, +91 prefix
    const link2 = buildWhatsAppLink(
      "+91 98765-43210",
      "வணக்கம் {name}, {days} நாட்கள்",
      { name: "முருகன்", gymName: "A1 Fitness", days: 5 }
    );
    assert.ok(link2);
    assert.ok(link2.startsWith("https://wa.me/919876543210?text="));
    assert.ok(link2.includes(encodeURIComponent("முருகன்")));

    // Invalid / empty numbers return null
    assert.equal(buildWhatsAppLink("", "Hello", { name: "Test", gymName: "A1" }), null);
    assert.equal(buildWhatsAppLink("12345", "Hello", { name: "Test", gymName: "A1" }), null);
    assert.equal(buildWhatsAppLink("abcdefghij", "Hello", { name: "Test", gymName: "A1" }), null);
  });

  it("Money-Lost Meter SQL summary computes total INR at risk cleanly for a gym", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected a gym");

    const summary = await getMoneyLostSummary(gym.id);
    assert.ok(typeof summary.unpaidTotal === "number");
    assert.ok(typeof summary.unpaidCount === "number");
    assert.ok(typeof summary.expiringSoonTotal === "number");
    assert.ok(typeof summary.expiringSoonCount === "number");
    assert.ok(typeof summary.absentTotal === "number");
    assert.ok(typeof summary.absentCount === "number");
    assert.ok(typeof summary.totalAtRisk === "number");
    assert.equal(
      summary.totalAtRisk,
      summary.unpaidTotal + summary.expiringSoonTotal + summary.absentTotal,
      "Total at risk must equal the sum of unpaid, expiring, and absent components"
    );
  });

  it("3-Day Absence Radar returns active members absent >= 3 days with pagination", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected a gym");

    const result = await getAbsentActiveMembers(gym.id, { page: 1, pageSize: 10 });
    assert.ok(Array.isArray(result.rows));
    assert.ok(typeof result.totalCount === "number");
    assert.ok(typeof result.totalPages === "number");
    assert.equal(result.page, 1);
    assert.equal(result.pageSize, 10);

    for (const m of result.rows) {
      assert.ok(m.memberId);
      assert.ok(m.fullName);
      assert.ok(m.daysAbsent >= 3, `Expected daysAbsent >= 3, got ${m.daysAbsent}`);
      // Same boundary as the app: a membership is active through its last IST calendar day.
      assert.ok(m.endDate >= istStartOfDay(new Date()), "Member must have an active membership");
    }
  });

  it("Win-Back Queue filters by dormant buckets (30d, 60d, 90d, all)", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected a gym");

    const [b30, b60, b90, bAll] = await Promise.all([
      getDormantMembers(gym.id, { bucket: "30", page: 1, pageSize: 10 }),
      getDormantMembers(gym.id, { bucket: "60", page: 1, pageSize: 10 }),
      getDormantMembers(gym.id, { bucket: "90", page: 1, pageSize: 10 }),
      getDormantMembers(gym.id, { bucket: "all", page: 1, pageSize: 10 }),
    ]);

    assert.ok(Array.isArray(b30.rows));
    assert.ok(Array.isArray(b60.rows));
    assert.ok(Array.isArray(b90.rows));
    assert.ok(Array.isArray(bAll.rows));

    // Verify 30-day bucket members are between 15 and 45 days expired
    for (const m of b30.rows) {
      assert.ok(
        m.daysSinceExpiry >= 15 && m.daysSinceExpiry <= 45,
        `Expected 30d bucket (15-45d), got ${m.daysSinceExpiry}`
      );
    }

    // Verify 60-day bucket members are between 46 and 75 days expired
    for (const m of b60.rows) {
      assert.ok(
        m.daysSinceExpiry >= 46 && m.daysSinceExpiry <= 75,
        `Expected 60d bucket (46-75d), got ${m.daysSinceExpiry}`
      );
    }
  });

  it("Retention follow-up creation writes to RetentionFollowUp and appends to AuditLog", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);
    const member = await prisma.member.findFirst({ where: { gymId: gym.id } });
    assert.ok(member);
    const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(user);

    const followUp = await prisma.$transaction(async (tx) => {
      const fu = await tx.retentionFollowUp.create({
        data: {
          gymId: gym.id,
          memberId: member.id,
          userId: user.id,
          type: "ABSENCE",
          channel: "WHATSAPP",
          notes: "Spoke to member, promised to visit tomorrow",
          outcome: "PROMISED_TO_RETURN",
        },
      });

      await writeAudit(tx, {
        gymId: gym.id,
        action: "RETENTION_FOLLOW_UP_LOGGED",
        actor: { userId: user.id, role: user.role },
        memberId: member.id,
        entity: "RetentionFollowUp",
        entityId: fu.id,
        after: {
          type: "ABSENCE",
          channel: "WHATSAPP",
          notes: "Spoke to member, promised to visit tomorrow",
          outcome: "PROMISED_TO_RETURN",
          memberName: member.fullName,
        },
      });

      return fu;
    });

    assert.ok(followUp.id);
    assert.equal(followUp.outcome, "PROMISED_TO_RETURN");
    assert.equal(followUp.type, "ABSENCE");

    // Verify audit log row was written
    const audit = await prisma.auditLog.findFirst({
      where: {
        gymId: gym.id,
        action: "RETENTION_FOLLOW_UP_LOGGED",
        entityId: followUp.id,
      },
    });
    assert.ok(audit, "AuditLog entry must be recorded for follow-up");
    assert.equal(audit.entity, "RetentionFollowUp");
  });

  it("Feature flag retention_radar blocks actions when disabled and allows when enabled", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);

    // Disable retention_radar
    await setGymSetting(prisma, gym.id, "retention_radar", "false");
    assert.equal(await isFeatureEnabled(gym.id, "retention_radar"), false);

    await assert.rejects(
      async () => {
        await assertFeatureForAction(gym.id, "retention_radar");
      },
      (err: any) => err.message.includes("retention_radar is disabled")
    );

    // Re-enable retention_radar
    await setGymSetting(prisma, gym.id, "retention_radar", "true");
    assert.equal(await isFeatureEnabled(gym.id, "retention_radar"), true);
  });
});

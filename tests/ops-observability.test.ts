import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());
import { prisma } from "../src/backend/prisma";
import { assessDbRole, assessJob, assessNotifications, getDeepHealth, STALE_RUNNING_MS, type JobRunRow } from "../src/backend/ops-health";

after(async () => { await prisma.$disconnect(); });

const now = new Date("2026-12-04T10:00:00Z");
const row = (patch: Partial<JobRunRow>): JobRunRow => ({ job: "daily-maintenance", runKey: "2026-12-04", status: "SUCCEEDED", attempt: 1, startedAt: new Date(now.getTime() - 3_600_000), finishedAt: new Date(now.getTime() - 3_500_000), error: null, lastSuccessAt: new Date(now.getTime() - 3_500_000), ...patch });
const codes = (alerts: Array<{ code: string }>) => alerts.map((a) => a.code).sort();

describe("Shift-right: JobRun status transitions", () => {
  it("a fresh SUCCEEDED run is healthy", () => {
    assert.deepEqual(codes(assessJob("daily-maintenance", row({}), now).alerts), []);
  });
  it("RUNNING within the stale window is healthy; past it is a stale claim", () => {
    const fresh = row({ status: "RUNNING", startedAt: new Date(now.getTime() - 60_000), finishedAt: null });
    assert.deepEqual(codes(assessJob("daily-maintenance", fresh, now).alerts), []);
    const stale = row({ status: "RUNNING", startedAt: new Date(now.getTime() - STALE_RUNNING_MS - 1), finishedAt: null });
    const result = assessJob("daily-maintenance", stale, now);
    assert.deepEqual(codes(result.alerts), ["JOB_STALE_RUNNING"]);
    assert.equal(result.summary.latest?.status, "STALE_RUNNING");
  });
  it("FAILED is critical and carries the error", () => {
    const result = assessJob("daily-maintenance", row({ status: "FAILED", error: "reminders: provider timeout", attempt: 2 }), now);
    assert.deepEqual(codes(result.alerts), ["JOB_FAILED"]);
    assert.match(result.alerts[0].message, /attempt 2.*provider timeout/);
  });
  it("daily maintenance with no success in 26 h, or never, is overdue", () => {
    assert.deepEqual(codes(assessJob("daily-maintenance", row({ lastSuccessAt: new Date(now.getTime() - 27 * 3_600_000) }), now).alerts), ["JOB_OVERDUE"]);
    assert.deepEqual(codes(assessJob("daily-maintenance", undefined, now).alerts), ["JOB_OVERDUE"]);
  });
  it("biometric sync has no freshness requirement (gyms without devices never run it)", () => {
    assert.deepEqual(codes(assessJob("biometric-sync", undefined, now).alerts), []);
  });
});

describe("Shift-right: NotificationLog outcomes", () => {
  it("FAILED is critical, SKIPPED_UNCONFIGURED and stuck PENDING are warnings", () => {
    assert.deepEqual(assessNotifications({ SENT: 40 }, 0), []);
    const alerts = assessNotifications({ SENT: 3, FAILED: 2, SKIPPED_UNCONFIGURED: 5 }, 1);
    assert.deepEqual(alerts.map((a) => `${a.level}:${a.code}`).sort(), ["critical:NOTIFICATIONS_FAILED", "warning:NOTIFICATIONS_STUCK", "warning:NOTIFICATIONS_UNCONFIGURED"]);
  });
});

describe("Shift-right: deep health against the real database", () => {
  it("reports schema integrity, worker facts and a plan-rule fingerprint", async () => {
    const health = await getDeepHealth();
    assert.ok(health.status === "ok" || health.status === "degraded");
    if (!("db" in health)) throw new Error("database should be reachable in tests");
    assert.equal(health.db.migrationsFailed, 0);
    assert.deepEqual(health.db.auditTriggers, ["audit_log_block_truncate", "audit_log_append_only", "platform_audit_log_block_truncate", "platform_audit_log_append_only"].sort());
    assert.equal(health.worker.pid, process.pid);
    assert.match(health.worker.planRules.fingerprint, /^[0-9a-f]{16}$/);
    assert.ok(health.jobs.some((j) => j.job === "daily-maintenance"));
    assert.ok(["SENT", "FAILED", "SKIPPED_UNCONFIGURED", "PENDING"].every((k) => k in health.notifications24h));
  });
});

describe("runtime database role", () => {
  const safe = { superuser: false, bypassRls: false, ownsAuditTables: false, canRewriteAudit: false };
  it("a restricted role raises nothing", () => assert.deepEqual(assessDbRole(safe), []));
  for (const flag of ["superuser", "bypassRls", "ownsAuditTables", "canRewriteAudit"] as const) {
    it(`warns when the role ${flag}`, () => {
      const alerts = assessDbRole({ ...safe, [flag]: true });
      assert.deepEqual(codes(alerts), ["AUDIT_ROLE_PRIVILEGED"]);
      assert.equal(alerts[0]!.level, "warning");
      assert.match(alerts[0]!.message, /DATABASE_ROLES.md/);
    });
  }
});

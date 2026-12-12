import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { istDateKey } from "@/shared/ist-date";
import { acrossCompanies, companySchemas, forEachCompany } from "@/backend/tenancy/registry";
import { ensurePlanRules, planRulesLoadedAt } from "@/backend/plan-rules";
import { PLAN_CATALOG } from "@/shared/plan-catalog";

/**
 * Shift-right production observability, read by GET /api/health/deep
 * (CRON_SECRET) and scripts/ops/monitor.ts. Everything is aggregated in SQL and
 * bounded, so it is safe to poll every minute.
 *
 *  - JobRun: latest run per job, RUNNING → SUCCEEDED/FAILED, stale RUNNING
 *    claims (a crashed worker; the next trigger takes them over), takeovers.
 *  - NotificationLog: last 24 h by status. SKIPPED_UNCONFIGURED means no
 *    WhatsApp provider is set (nothing was sent); FAILED means a provider refused.
 *  - Interface errors reported by error boundaries (reportUiError), per IST day.
 *  - Worker facts staging parity checks need: pid, time zone, plan-rule fingerprint.
 */

export type AlertLevel = "critical" | "warning";
export interface OpsAlert { level: AlertLevel; code: string; message: string }

export const JOB_EXPECTATIONS: Record<string, { maxSuccessAgeHours: number | null }> = {
  "daily-maintenance": { maxSuccessAgeHours: 26 },
  "biometric-sync": { maxSuccessAgeHours: null },
};
export const STALE_RUNNING_MS = 2 * 60 * 60 * 1000; // matches src/backend/jobs/job-run.ts DEFAULT_STALE_MS
// NotificationLog.sentAt is set when the row is claimed (default now()), so it is also the claim time for PENDING rows.
const UI_ERROR_DAILY_WARN = 20;
const PENDING_NOTIFICATION_STUCK_MS = 15 * 60 * 1000;
export const UI_ERROR_KEY_PREFIX = "telemetry:ui-error:";
/** Engine-level guards that keep AuditLog / PlatformAuditLog append-only. */
export const AUDIT_TRIGGERS = ["audit_log_append_only", "audit_log_block_truncate", "platform_audit_log_append_only", "platform_audit_log_block_truncate"] as const;

export interface DbRoleFacts { superuser: boolean; bypassRls: boolean; ownsAuditTables: boolean; canRewriteAudit: boolean }

/**
 * Triggers only bind a role that cannot switch them off. A superuser (or the tables' owner) can
 * disable triggers or set session_replication_role, so the runtime role must be neither.
 */
export function assessDbRole(role: DbRoleFacts): OpsAlert[] {
  const reasons = [
    role.superuser && "is a superuser",
    role.bypassRls && "bypasses row security",
    role.ownsAuditTables && "owns the audit tables",
    role.canRewriteAudit && "holds UPDATE/DELETE/TRUNCATE on the audit tables",
  ].filter(Boolean);
  if (!reasons.length) return [];
  return [{ level: "warning", code: "AUDIT_ROLE_PRIVILEGED", message: `The app's database role ${reasons.join(", ")}; the audit trail is not tamper-proof. See deploy/DATABASE_ROLES.md.` }];
}

/** Same value in every worker once they have loaded the same Super-Admin plan rules. */
export function planCatalogFingerprint(): string {
  const tiers = (["STARTER", "GROWTH_PRO", "ENTERPRISE"] as const).map((tier) => [tier, PLAN_CATALOG[tier]]);
  return createHash("sha256").update(JSON.stringify(tiers)).digest("hex").slice(0, 16);
}

export interface JobRunRow { job: string; runKey: string; status: string; attempt: number; startedAt: Date; finishedAt: Date | null; error: string | null; lastSuccessAt: Date | null }

/** Pure: health of one job from its latest JobRun row (undefined = never ran). */
export function assessJob(job: string, row: JobRunRow | undefined, now: Date) {
  const alerts: OpsAlert[] = [];
  const stale = row?.status === "RUNNING" && now.getTime() - row.startedAt.getTime() > STALE_RUNNING_MS;
  const successAgeHours = row?.lastSuccessAt ? (now.getTime() - row.lastSuccessAt.getTime()) / 3600_000 : null;
  const maxAge = JOB_EXPECTATIONS[job]?.maxSuccessAgeHours ?? null;
  if (stale) alerts.push({ level: "critical", code: "JOB_STALE_RUNNING", message: `${job} has been RUNNING since ${row!.startedAt.toISOString()} (crashed worker?). The next trigger will take it over.` });
  if (row?.status === "FAILED") alerts.push({ level: "critical", code: "JOB_FAILED", message: `${job} run ${row.runKey} FAILED (attempt ${row.attempt}): ${row.error ?? "no message"}` });
  if (maxAge !== null && (successAgeHours === null || successAgeHours > maxAge)) {
    alerts.push({ level: "critical", code: "JOB_OVERDUE", message: successAgeHours === null ? `${job} has never succeeded.` : `${job} last succeeded ${successAgeHours.toFixed(1)} h ago (limit ${maxAge} h).` });
  }
  const summary = { job, latest: row ? { runKey: row.runKey, status: stale ? "STALE_RUNNING" : row.status, attempt: row.attempt, startedAt: row.startedAt, finishedAt: row.finishedAt, error: row.error } : null, lastSuccessAt: row?.lastSuccessAt ?? null };
  return { summary, alerts };
}

/** Pure: alerts for the last 24 h of WhatsApp outcomes. */
export function assessNotifications(counts: Record<string, number>, stuckPending: number): OpsAlert[] {
  const alerts: OpsAlert[] = [];
  if ((counts.FAILED ?? 0) > 0) alerts.push({ level: "critical", code: "NOTIFICATIONS_FAILED", message: `${counts.FAILED} WhatsApp message(s) were refused by the provider in the last 24 h.` });
  if ((counts.SKIPPED_UNCONFIGURED ?? 0) > 0) alerts.push({ level: "warning", code: "NOTIFICATIONS_UNCONFIGURED", message: `${counts.SKIPPED_UNCONFIGURED} message(s) were not sent because no WhatsApp provider is configured.` });
  if (stuckPending > 0) alerts.push({ level: "warning", code: "NOTIFICATIONS_STUCK", message: `${stuckPending} message(s) have been PENDING for more than 15 minutes.` });
  return alerts;
}

export async function getDeepHealth(now = new Date()) {
  const alerts: OpsAlert[] = [];
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return { status: "down" as const, checkedAt: now.toISOString(), alerts: [{ level: "critical" as const, code: "DB_UNREACHABLE", message: "PostgreSQL did not answer." }] };
  }
  const dbLatencyMs = Date.now() - started;

  await ensurePlanRules();
  const today = istDateKey(now);
  const since24h = new Date(now.getTime() - 24 * 3600_000);

  const [migrationRows, triggerRows, roleRows, jobRows, takeovers, failed48h, notificationRows, stuckPending, uiErrorRows] = await Promise.all([
    prisma.$queryRaw<{ applied: number; failed: number }[]>`
      SELECT count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS applied,
             count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS failed
      FROM "_prisma_migrations"`,
    prisma.$queryRaw<{ tgname: string }[]>`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D' AND tgname IN ('audit_log_append_only', 'audit_log_block_truncate', 'platform_audit_log_append_only', 'platform_audit_log_block_truncate')`,
    prisma.$queryRaw<DbRoleFacts[]>`
      SELECT r.rolsuper AS "superuser", r.rolbypassrls AS "bypassRls",
             EXISTS (SELECT 1 FROM pg_class c WHERE c.oid IN ('"AuditLog"'::regclass, '"PlatformAuditLog"'::regclass) AND pg_has_role(current_user, c.relowner, 'USAGE')) AS "ownsAuditTables",
             (has_table_privilege('"AuditLog"', 'UPDATE') OR has_table_privilege('"AuditLog"', 'DELETE') OR has_table_privilege('"AuditLog"', 'TRUNCATE')
              OR has_table_privilege('"PlatformAuditLog"', 'UPDATE') OR has_table_privilege('"PlatformAuditLog"', 'DELETE') OR has_table_privilege('"PlatformAuditLog"', 'TRUNCATE')) AS "canRewriteAudit"
      FROM pg_roles r WHERE r.rolname = current_user`,
    prisma.$queryRaw<JobRunRow[]>`
      SELECT DISTINCT ON (r."job") r."job", r."runKey", r."status", r."attempt", r."startedAt", r."finishedAt", left(r."error", 300) AS "error",
             (SELECT max(s."finishedAt") FROM "JobRun" s WHERE s."job" = r."job" AND s."status" = 'SUCCEEDED') AS "lastSuccessAt"
      FROM "JobRun" r ORDER BY r."job", r."startedAt" DESC`,
    prisma.jobRun.count({ where: { attempt: { gt: 1 }, startedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } } }),
    prisma.jobRun.count({ where: { status: "FAILED", startedAt: { gte: new Date(now.getTime() - 48 * 3600_000) } } }),
    // Message logs live with each company, so ask every one of them.
    forEachCompany(() => prisma.notificationLog.groupBy({ by: ["status"], where: { sentAt: { gte: since24h } }, _count: { _all: true } })).then((all) => all.flat()),
    forEachCompany(() => prisma.notificationLog.count({ where: { status: "PENDING", sentAt: { lt: new Date(now.getTime() - PENDING_NOTIFICATION_STUCK_MS) } } })).then((all) => all.reduce((a, b) => a + b, 0)),
    prisma.rateLimit.findMany({ where: { key: { startsWith: `${UI_ERROR_KEY_PREFIX}` , endsWith: `:${today}` } }, select: { key: true, count: true } }),
  ]);

  // Schema integrity
  const migrations = migrationRows[0] ?? { applied: 0, failed: 0 };
  if (migrations.failed > 0) alerts.push({ level: "critical", code: "MIGRATION_FAILED", message: `${migrations.failed} migration(s) failed or unfinished.` });
  // A company whose tables were not upgraded with the last release would break only for that customer.
  if ((await companySchemas()).length > 0) {
    const counts = await acrossCompanies<{ schema: string | null; applied: number }>((table, schema) =>
      Prisma.sql`SELECT ${schema}::text AS "schema", count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS "applied" FROM ${table("_prisma_migrations")}`);
    const behind = counts.filter((c) => c.schema !== null && c.applied < migrations.applied);
    if (behind.length > 0) alerts.push({ level: "critical", code: "COMPANY_SCHEMA_BEHIND", message: `${behind.length} company database(s) are missing updates. Run: npm run db:migrate:companies` });
  }
  const triggers = new Set(triggerRows.map((row) => row.tgname));
  for (const name of AUDIT_TRIGGERS) {
    if (!triggers.has(name)) alerts.push({ level: "critical", code: "AUDIT_TRIGGER_MISSING", message: `Append-only trigger ${name} is missing or disabled.` });
  }
  const role: DbRoleFacts = roleRows[0] ?? { superuser: true, bypassRls: true, ownsAuditTables: true, canRewriteAudit: true };
  alerts.push(...assessDbRole(role));

  // Jobs
  const jobs = Object.keys(JOB_EXPECTATIONS).map((job) => {
    const assessed = assessJob(job, jobRows.find((r) => r.job === job), now);
    alerts.push(...assessed.alerts);
    return assessed.summary;
  });
  if (takeovers > 0) alerts.push({ level: "warning", code: "JOB_TAKEOVERS", message: `${takeovers} job run(s) needed a retry or stale-claim takeover in the last 7 days.` });

  // Notifications
  const notifications: Record<string, number> = { SENT: 0, FAILED: 0, SKIPPED_UNCONFIGURED: 0, PENDING: 0 };
  for (const row of notificationRows) notifications[row.status] = (notifications[row.status] ?? 0) + (typeof row._count === "object" ? row._count._all ?? 0 : 0);
  alerts.push(...assessNotifications(notifications, stuckPending));

  // Interface errors
  const uiErrors = Object.fromEntries(uiErrorRows.map((row) => [row.key.slice(UI_ERROR_KEY_PREFIX.length).split(":")[0], row.count]));
  const uiErrorTotal = uiErrorRows.reduce((sum, row) => sum + row.count, 0);
  if (uiErrorTotal >= UI_ERROR_DAILY_WARN) alerts.push({ level: "warning", code: "UI_ERRORS", message: `${uiErrorTotal} interface error(s) reported today.` });

  // Worker facts
  const tzOffsetMinutes = -now.getTimezoneOffset();
  if (process.env.NODE_ENV === "production" && tzOffsetMinutes !== 330) alerts.push({ level: "warning", code: "TZ_NOT_IST", message: `Process time zone offset is ${tzOffsetMinutes} min; production and staging should run with TZ=Asia/Kolkata.` });

  const status = alerts.some((a) => a.level === "critical") ? "degraded" : "ok";
  return {
    status: status as "ok" | "degraded",
    checkedAt: now.toISOString(),
    alerts,
    db: { latencyMs: dbLatencyMs, migrationsApplied: migrations.applied, migrationsFailed: migrations.failed, auditTriggers: [...triggers].sort(), runtimeRole: { ...role, auditTamperProof: assessDbRole(role).length === 0 } },
    jobs,
    jobTakeovers7d: takeovers,
    jobFailures48h: failed48h,
    notifications24h: notifications,
    notificationsStuckPending: stuckPending,
    uiErrorsToday: { total: uiErrorTotal, byScope: uiErrors },
    worker: { pid: process.pid, uptimeSec: Math.round(process.uptime()), tz: process.env.TZ ?? null, tzOffsetMinutes, node: process.version, planRules: { fingerprint: planCatalogFingerprint(), loadedAt: planRulesLoadedAt() ? new Date(planRulesLoadedAt()).toISOString() : null } },
  };
}

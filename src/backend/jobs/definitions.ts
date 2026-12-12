import { controlDb, prisma } from "@/backend/prisma";
import { companySchemasEnabled } from "@/backend/tenancy/context";
import { forEachCompany } from "@/backend/tenancy/registry";
import { istAddDays, istDateKey } from "@/shared/ist-date";
import { IST_OFFSET_MINUTES } from "@/shared/time";
import { retryFailedDeviceCommands, sweepAccessStatus } from "@/backend/jobs/access-sweep";
import { runReminders } from "@/backend/jobs/reminders";
import { runJob, type JobContext, type JobOutcome, type RunJobOptions } from "@/backend/jobs/job-run";

/**
 * VPS scheduled jobs. Run windows are IST calendar periods, computed here —
 * so a job fired at 00:05 IST on a UTC server belongs to the correct day
 * whatever timezone cron itself uses.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Runs a job step for every company and adds up the counts it reports. */
function everyCompany(step: (ctx: JobContext) => Promise<unknown>) {
  return async (ctx: JobContext) => {
    if (!companySchemasEnabled()) return step(ctx);
    const total: Record<string, unknown> = {};
    for (const result of await forEachCompany(() => step(ctx))) {
      for (const [key, value] of Object.entries((result ?? {}) as Record<string, unknown>)) {
        if (typeof value === "number") total[key] = ((total[key] as number | undefined) ?? 0) + value;
        else if (Array.isArray(value)) total[key] = [...((total[key] as unknown[] | undefined) ?? []), ...value];
        else total[key] = value;
      }
    }
    return total;
  };
}

/** Housekeeping of short-lived security tables. */
async function housekeeping(ctx: JobContext) {
  const dayAgo = new Date(ctx.now.getTime() - DAY_MS);
  const jobRunCutoff = new Date(ctx.now.getTime() - 90 * DAY_MS);
  const rateLimitWhere = { windowStart: { lt: dayAgo } };
  const otpWhere = { expiresAt: { lt: dayAgo } };
  const webAuthnChallengeWhere = { expiresAt: { lt: ctx.now } };
  const jobRunWhere = { startedAt: { lt: jobRunCutoff }, status: { not: "RUNNING" } };
  if (ctx.dryRun) {
    const [rateLimits, otps, webAuthnChallenges, jobRuns] = await Promise.all([
      prisma.rateLimit.count({ where: rateLimitWhere }),
      prisma.memberOtp.count({ where: otpWhere }),
      forEachCompany(() => prisma.webAuthnChallenge.count({ where: webAuthnChallengeWhere })).then(sum),
      prisma.jobRun.count({ where: jobRunWhere }),
    ]);
    return { wouldDelete: { rateLimits, expiredOtps: otps, expiredWebAuthnChallenges: webAuthnChallenges, oldJobRuns: jobRuns } };
  }
  const [rateLimits, otps, webAuthnChallenges, jobRuns] = await Promise.all([
    prisma.rateLimit.deleteMany({ where: rateLimitWhere }),
    prisma.memberOtp.deleteMany({ where: otpWhere }),
    forEachCompany(() => prisma.webAuthnChallenge.deleteMany({ where: webAuthnChallengeWhere })).then((all) => ({ count: sum(all.map((r) => r.count)) })),
    prisma.jobRun.deleteMany({ where: jobRunWhere }),
  ]);
  return { deleted: { rateLimits: rateLimits.count, expiredOtps: otps.count, expiredWebAuthnChallenges: webAuthnChallenges.count, oldJobRuns: jobRuns.count } };
}

/**
 * Idempotent, bounded subscription lifecycle sweep with a platform audit record per transition.
 * `onlyGymIds` narrows the sweep (tests); the scheduled job always sweeps every gym.
 */
export async function subscriptionLifecycle(ctx: Pick<JobContext, "now" | "dryRun">, onlyGymIds?: string[]) {
  const scope = onlyGymIds ? { id: { in: onlyGymIds } } : {};
  let graceCount = 0;
  let suspendedCount = 0;
  if (ctx.dryRun) {
    const [enteringGrace, expiringGrace] = await Promise.all([
      prisma.gym.count({ where: { ...scope, subscriptionStatus: { in: ["ACTIVE", "TRIAL"] }, subscriptionEndsAt: { lte: ctx.now } } }),
      prisma.gym.count({ where: { ...scope, subscriptionStatus: "GRACE", graceEndsAt: { lte: ctx.now } } }),
    ]);
    return { wouldEnterGrace: enteringGrace, wouldSuspend: expiringGrace, dryRun: true };
  }
  const batchSize = 100;
  while (true) {
    const rows = await prisma.gym.findMany({ where: { ...scope, subscriptionStatus: { in: ["ACTIVE", "TRIAL"] }, subscriptionEndsAt: { lte: ctx.now } }, orderBy: { id: "asc" }, take: batchSize, select: { id: true, subscriptionEndsAt: true } });
    if (!rows.length) break;
    if (!ctx.dryRun) await prisma.$transaction(async (tx) => {
      const audit: { actorEmail: string; action: string; targetGymId: string; beforeJson: object; afterJson: object }[] = [];
      for (const row of rows) {
        const result = await tx.gym.updateMany({ where: { id: row.id, subscriptionStatus: { in: ["ACTIVE", "TRIAL"] }, subscriptionEndsAt: { lte: ctx.now } }, data: { subscriptionStatus: "GRACE", graceEndsAt: row.subscriptionEndsAt ? istAddDays(row.subscriptionEndsAt, 5) : istAddDays(ctx.now, 5) } });
        if (result.count) audit.push({ actorEmail: "system:daily-maintenance", action: "SUBSCRIPTION_ENTERED_GRACE", targetGymId: row.id, beforeJson: { status: "ACTIVE_OR_TRIAL" }, afterJson: { status: "GRACE" } });
      }
      if (audit.length) await (companySchemasEnabled() ? controlDb : tx).platformAuditLog.createMany({ data: audit });
      graceCount += audit.length;
    });
    if (rows.length < batchSize) break;
  }
  while (true) {
    const rows = await prisma.gym.findMany({ where: { ...scope, subscriptionStatus: "GRACE", graceEndsAt: { lte: ctx.now } }, orderBy: { id: "asc" }, take: batchSize, select: { id: true } });
    if (!rows.length) break;
    if (!ctx.dryRun) await prisma.$transaction(async (tx) => {
      const audit: { actorEmail: string; action: string; targetGymId: string; beforeJson: object; afterJson: object }[] = [];
      for (const row of rows) {
        const result = await tx.gym.updateMany({ where: { id: row.id, subscriptionStatus: "GRACE", graceEndsAt: { lte: ctx.now } }, data: { subscriptionStatus: "SUSPENDED" } });
        if (result.count) audit.push({ actorEmail: "system:daily-maintenance", action: "SUBSCRIPTION_SUSPENDED", targetGymId: row.id, beforeJson: { status: "GRACE" }, afterJson: { status: "SUSPENDED" } });
      }
      if (audit.length) await (companySchemasEnabled() ? controlDb : tx).platformAuditLog.createMany({ data: audit });
      suspendedCount += audit.length;
    });
    if (rows.length < batchSize) break;
  }
  return { enteredGrace: graceCount, suspended: suspendedCount, dryRun: ctx.dryRun };
}

/** Each step is isolated: one failing step is reported, the others still run; the job fails if any step failed. */
async function steps(ctx: JobContext, list: [string, (c: JobContext) => Promise<unknown>][]) {
  const out: Record<string, unknown> = {};
  const failed: string[] = [];
  for (const [name, fn] of list) {
    try {
      out[name] = await fn(ctx);
    } catch (err) {
      failed.push(name);
      out[name] = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  if (failed.length) throw Object.assign(new Error(`Steps failed: ${failed.join(", ")}`), { summary: out });
  return out;
}

export const JOBS = {
  /** Once per IST day (schedule ~00:05 IST): subscription and access expiry, reminders, housekeeping. */
  "daily-maintenance": {
    runKey: (now: Date) => istDateKey(now),
    run: (ctx: JobContext) =>
      steps(ctx, [
        ["accessStatus", everyCompany(sweepAccessStatus)],
        ["subscriptionLifecycle", everyCompany(subscriptionLifecycle)],
        ["reminders", everyCompany(runReminders)],
        ["housekeeping", housekeeping],
      ]),
  },
  /** Up to once per IST hour: status sweep + re-queue failed/exhausted device commands. */
  "biometric-sync": {
    runKey: (now: Date) => {
      const istHour = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000).getUTCHours();
      return `${istDateKey(now)}T${String(istHour).padStart(2, "0")}`;
    },
    run: (ctx: JobContext) =>
      steps(ctx, [
        ["accessStatus", everyCompany(sweepAccessStatus)],
        ["deviceRetry", everyCompany(retryFailedDeviceCommands)],
      ]),
  },
} as const;

export type JobName = keyof typeof JOBS;

export function isJobName(v: string): v is JobName {
  return Object.prototype.hasOwnProperty.call(JOBS, v);
}

export function runNamedJob(name: JobName, opts: RunJobOptions & { runKey?: string } = {}): Promise<JobOutcome> {
  const now = opts.now ?? new Date();
  const def = JOBS[name];
  return runJob(name, opts.runKey ?? def.runKey(now), def.run, { ...opts, now });
}

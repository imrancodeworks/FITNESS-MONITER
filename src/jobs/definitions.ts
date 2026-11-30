import { prisma } from "@/lib/prisma";
import { istDateKey } from "@/lib/ist-date";
import { IST_OFFSET_MINUTES } from "@/lib/time";
import { retryFailedDeviceCommands, sweepAccessStatus } from "@/jobs/access-sweep";
import { runReminders } from "@/jobs/reminders";
import { runJob, type JobContext, type JobOutcome, type RunJobOptions } from "@/jobs/job-run";

/**
 * VPS scheduled jobs. Run windows are IST calendar periods, computed here —
 * so a job fired at 00:05 IST on a UTC server belongs to the correct day
 * whatever timezone cron itself uses.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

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
      prisma.webAuthnChallenge.count({ where: webAuthnChallengeWhere }),
      prisma.jobRun.count({ where: jobRunWhere }),
    ]);
    return { wouldDelete: { rateLimits, expiredOtps: otps, expiredWebAuthnChallenges: webAuthnChallenges, oldJobRuns: jobRuns } };
  }
  const [rateLimits, otps, webAuthnChallenges, jobRuns] = await Promise.all([
    prisma.rateLimit.deleteMany({ where: rateLimitWhere }),
    prisma.memberOtp.deleteMany({ where: otpWhere }),
    prisma.webAuthnChallenge.deleteMany({ where: webAuthnChallengeWhere }),
    prisma.jobRun.deleteMany({ where: jobRunWhere }),
  ]);
  return { deleted: { rateLimits: rateLimits.count, expiredOtps: otps.count, expiredWebAuthnChallenges: webAuthnChallenges.count, oldJobRuns: jobRuns.count } };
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
  /** Once per IST day (schedule ~00:05 IST): expiry lock-out sweep, reminders (gated), housekeeping. */
  "daily-maintenance": {
    runKey: (now: Date) => istDateKey(now),
    run: (ctx: JobContext) =>
      steps(ctx, [
        ["accessStatus", sweepAccessStatus],
        ["reminders", runReminders],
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
        ["accessStatus", sweepAccessStatus],
        ["deviceRetry", retryFailedDeviceCommands],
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

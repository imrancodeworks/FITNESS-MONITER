import { hostname } from "node:os";
import { Prisma } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { log } from "@/backend/logger";

/**
 * Idempotent, overlap-safe job execution backed by the JobRun table.
 *
 * A run is identified by (job, runKey) — e.g. ("daily-maintenance",
 * "2026-11-30"). Claiming is a single INSERT on a unique index, so two cron
 * triggers firing at once (or a retry after success) cannot both run:
 *  - SUCCEEDED      → skipped (unless --force)
 *  - RUNNING, fresh → skipped (never overridden, even with --force)
 *  - FAILED / stale RUNNING (crashed worker) → taken over with a conditional
 *    UPDATE, so only one contender wins.
 * Dry runs never claim and never write.
 */

export interface JobContext {
  dryRun: boolean;
  now: Date;
}

export type JobSummary = Record<string, unknown>;

export type JobOutcome =
  | { status: "SUCCEEDED"; job: string; runKey: string; dryRun: boolean; attempt: number; summary: JobSummary; durationMs: number }
  | { status: "SKIPPED"; job: string; runKey: string; reason: string };

export interface RunJobOptions {
  dryRun?: boolean;
  force?: boolean;
  /** A RUNNING claim older than this is considered crashed and may be taken over. */
  staleAfterMs?: number;
  now?: Date;
}

const DEFAULT_STALE_MS = 2 * 60 * 60 * 1000;

async function claim(job: string, runKey: string, force: boolean, staleAfterMs: number): Promise<{ id: string; attempt: number } | { skip: string }> {
  const host = hostname().slice(0, 100);
  try {
    const row = await prisma.jobRun.create({ data: { job, runKey, status: "RUNNING", host }, select: { id: true, attempt: true } });
    return row;
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err;
  }
  const existing = await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job, runKey } } });
  const fresh = Date.now() - existing.startedAt.getTime() < staleAfterMs;
  if (existing.status === "RUNNING" && fresh) return { skip: `already running since ${existing.startedAt.toISOString()} on ${existing.host ?? "?"}` };
  if (existing.status === "SUCCEEDED" && !force) return { skip: `already succeeded at ${existing.finishedAt?.toISOString() ?? "?"} (use --force to re-run)` };

  // Take over a FAILED, stale-RUNNING or (with --force) SUCCEEDED run — only one contender wins.
  const taken = await prisma.jobRun.updateMany({
    where: { id: existing.id, status: existing.status, attempt: existing.attempt },
    data: { status: "RUNNING", attempt: { increment: 1 }, host, startedAt: new Date(), finishedAt: null, error: null },
  });
  if (taken.count !== 1) return { skip: "another worker claimed this run first" };
  return { id: existing.id, attempt: existing.attempt + 1 };
}

export async function runJob(
  job: string,
  runKey: string,
  fn: (ctx: JobContext) => Promise<JobSummary>,
  opts: RunJobOptions = {},
): Promise<JobOutcome> {
  const now = opts.now ?? new Date();
  const started = Date.now();

  if (opts.dryRun) {
    const summary = await fn({ dryRun: true, now });
    return { status: "SUCCEEDED", job, runKey, dryRun: true, attempt: 0, summary, durationMs: Date.now() - started };
  }

  const claimed = await claim(job, runKey, Boolean(opts.force), opts.staleAfterMs ?? DEFAULT_STALE_MS);
  if ("skip" in claimed) {
    log.info(`job.${job}`, "Skipped", { runKey, reason: claimed.skip });
    return { status: "SKIPPED", job, runKey, reason: claimed.skip };
  }

  log.info(`job.${job}`, "Started", { runKey, attempt: claimed.attempt });
  try {
    const summary = await fn({ dryRun: false, now });
    // Only the claim holder may close the run: if this worker ran past the stale window and
    // another one took the run over (attempt + 1), the newer attempt owns the row.
    const closed = await prisma.jobRun.updateMany({
      where: { id: claimed.id, attempt: claimed.attempt, status: "RUNNING" },
      data: { status: "SUCCEEDED", finishedAt: new Date(), summary: JSON.parse(JSON.stringify(summary)) as Prisma.InputJsonValue },
    });
    if (!closed.count) log.warn(`job.${job}`, "Finished after another worker took the run over; result not recorded", { runKey, attempt: claimed.attempt });
    log.info(`job.${job}`, "Succeeded", { runKey, durationMs: Date.now() - started });
    return { status: "SUCCEEDED", job, runKey, dryRun: false, attempt: claimed.attempt, summary, durationMs: Date.now() - started };
  } catch (err) {
    await prisma.jobRun
      .updateMany({
        where: { id: claimed.id, attempt: claimed.attempt, status: "RUNNING" },
        data: { status: "FAILED", finishedAt: new Date(), error: (err instanceof Error ? err.message : String(err)).slice(0, 1000) },
      })
      .catch((e) => log.error(`job.${job}`, "Could not record failure", e));
    log.error(`job.${job}`, "Failed", err, { runKey });
    throw err;
  }
}

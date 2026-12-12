import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/backend/prisma";
import { cronAuthError } from "../src/backend/cron-auth";
import { runJob } from "../src/backend/jobs/job-run";
import { JOBS } from "../src/backend/jobs/definitions";
import { sweepAccessStatus } from "../src/backend/jobs/access-sweep";
import { runReminders } from "../src/backend/jobs/reminders";
import { sendAutomatedNotification } from "../src/backend/notifications";
import { whatsAppStatus, type SendResult } from "../src/backend/whatsapp";
import { istAddDays, istToday } from "../src/shared/ist-date";

/**
 * Section 8 — OPS-01 (scheduled jobs: cron auth, JobRun claims, sweep, reminder dedupe) and
 * OPS-02 (append-only audit trail enforced by PostgreSQL), against the real database.
 * Job tests use private job names / run keys and a dedicated fixture gym, so they never run the
 * real daily maintenance against other gyms. The audit probes run inside one transaction that is
 * rolled back, so no probe rows are left in the append-only tables.
 */

const run = Date.now().toString(36);
const FIXTURE_SLUG = "ops8-fixture";
let gymId = "";
const members: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const today = istToday();

async function member(label: string, opts: { end?: number; start?: number; paid?: boolean; accessStatus?: string } = {}) {
  const m = await prisma.member.create({ data: { gymId, memberId: `OPS8-${run}-${label}`, fullName: `Ops8 ${label}`, phoneNumber: `5${String(Date.now() % 1e6).padStart(6, "0")}${String(members.length).padStart(3, "0")}`, accessStatus: opts.accessStatus ?? "ACTIVE" } });
  members.push(m.id);
  if (opts.end !== undefined) {
    const fee = 1000;
    const ms = await prisma.membership.create({ data: { gymId, memberId: m.id, startDate: istAddDays(today, opts.start ?? -20), endDate: istAddDays(today, opts.end), fee } });
    if (opts.paid !== false) {
      const user = await prisma.user.findFirstOrThrow({ where: { gymId }, select: { id: true } });
      const p = await prisma.payment.create({ data: { gymId, memberId: m.id, amount: fee, date: istAddDays(today, opts.start ?? -20), method: "CASH", mode: "CASH", recordedById: user.id } });
      await prisma.paymentAllocation.create({ data: { paymentId: p.id, membershipId: ms.id, amount: fee } });
    }
  }
  return m.id;
}

before(async () => {
  const data = {
    name: "Ops section 8 fixture", planTier: "ENTERPRISE" as const, subscriptionStatus: "ACTIVE" as const, isActive: true,
    subscriptionStartsAt: istAddDays(today, -30), subscriptionEndsAt: istAddDays(today, 3650), graceEndsAt: istAddDays(today, 3655),
    maxActiveMembers: 1_000_000, maxStaffUsers: 100,
  };
  gymId = (await prisma.gym.upsert({ where: { slug: FIXTURE_SLUG }, create: { slug: FIXTURE_SLUG, ...data }, update: data, select: { id: true } })).id;
  await prisma.user.upsert({ where: { email: "ops8.manager@aimrix.test" }, create: { email: "ops8.manager@aimrix.test", name: "Ops8 manager", role: "BRANCH_MANAGER", gymId, password: "not-a-login" }, update: { gymId, isActive: true }, select: { id: true } });
});

after(async () => {
  await prisma.member.updateMany({ where: { id: { in: members } }, data: { isArchived: true } });
  await prisma.jobRun.deleteMany({ where: { job: { startsWith: `ops8-${run}` } } });
  await prisma.$disconnect();
});

describe("OPS-01 cron endpoint authentication", () => {
  const req = (auth?: string) => new NextRequest("http://localhost/api/cron/reminders", { method: "POST", headers: auth ? { authorization: auth } : {} });
  it("refuses a missing, wrong or non-Bearer secret with 401, and 503 when no secret is configured", async () => {
    const saved = process.env.CRON_SECRET;
    try {
      process.env.CRON_SECRET = "correct-horse-battery-staple";
      for (const bad of [undefined, "Bearer wrong", "Bearer ", "Basic correct-horse-battery-staple", "correct-horse-battery-staple", "Bearer correct-horse-battery-staplex"]) {
        const res = cronAuthError(req(bad));
        assert.ok(res, `${bad ?? "no header"} must be refused`);
        assert.equal(res.status, 401);
      }
      assert.equal(cronAuthError(req("Bearer correct-horse-battery-staple")), null);
      process.env.CRON_SECRET = "";
      assert.equal(cronAuthError(req("Bearer anything"))?.status, 503, "an unset secret must never mean 'open'");
    } finally {
      process.env.CRON_SECRET = saved;
    }
  });
});

describe("OPS-01 JobRun claims", () => {
  it("two overlapping runs for one IST day: exactly one executes, the other is a no-op", async () => {
    const job = `ops8-${run}-overlap`;
    let calls = 0;
    const work = async () => { calls++; await sleep(300); return { ok: true }; };
    const [a, b] = await Promise.all([runJob(job, "2026-12-05", work), runJob(job, "2026-12-05", work)]);
    assert.equal(calls, 1);
    assert.deepEqual([a.status, b.status].sort(), ["SKIPPED", "SUCCEEDED"]);
    const again = await runJob(job, "2026-12-05", work);
    assert.equal(again.status, "SKIPPED");
    assert.match((again as { reason: string }).reason, /already succeeded/);
    assert.equal(calls, 1);
    const row = await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job, runKey: "2026-12-05" } } });
    assert.equal(row.status, "SUCCEEDED");
    assert.equal(row.attempt, 1);
  });

  it("a fresh RUNNING claim is never overridden (even with force); a stale one is taken over by exactly one worker", async () => {
    const job = `ops8-${run}-stale`;
    await prisma.jobRun.create({ data: { job, runKey: "fresh", status: "RUNNING", startedAt: new Date(Date.now() - 60_000) } });
    let calls = 0;
    const work = async () => { calls++; await sleep(150); return {}; };
    assert.equal((await runJob(job, "fresh", work, { force: true })).status, "SKIPPED");
    assert.equal(calls, 0);

    await prisma.jobRun.create({ data: { job, runKey: "stale", status: "RUNNING", startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000), host: "crashed-worker" } });
    const results = await Promise.all([runJob(job, "stale", work), runJob(job, "stale", work), runJob(job, "stale", work)]);
    assert.equal(calls, 1, "only one contender may take over a crashed claim");
    assert.equal(results.filter((r) => r.status === "SUCCEEDED").length, 1);
    const row = await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job, runKey: "stale" } } });
    assert.equal(row.status, "SUCCEEDED");
    assert.equal(row.attempt, 2);
  });

  it("a FAILED run is retried by the next trigger", async () => {
    const job = `ops8-${run}-failed`;
    await assert.rejects(runJob(job, "k", async () => { throw new Error("provider down"); }));
    const failed = await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job, runKey: "k" } } });
    assert.equal(failed.status, "FAILED");
    assert.match(failed.error ?? "", /provider down/);
    const retry = await runJob(job, "k", async () => ({ retried: true }));
    assert.equal(retry.status, "SUCCEEDED");
    assert.equal((await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job, runKey: "k" } } })).attempt, 2);
  });

  it("a worker whose claim was taken over cannot overwrite the newer attempt's row", async () => {
    const job = `ops8-${run}-takeover`;
    const takeOver = () => prisma.jobRun.update({ where: { job_runKey: { job, runKey: "k" } }, data: { attempt: { increment: 1 }, startedAt: new Date(), host: "newer-worker" } });
    await runJob(job, "k", async () => { await takeOver(); return { late: true }; });
    const row = await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job, runKey: "k" } } });
    assert.equal(row.status, "RUNNING", "the late finisher must not mark the newer attempt SUCCEEDED");
    assert.equal(row.host, "newer-worker");

    const job2 = `ops8-${run}-takeover-fail`;
    const takeOver2 = () => prisma.jobRun.update({ where: { job_runKey: { job: job2, runKey: "k" } }, data: { attempt: { increment: 1 }, startedAt: new Date() } });
    await assert.rejects(runJob(job2, "k", async () => { await takeOver2(); throw new Error("late failure"); }));
    assert.equal((await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job: job2, runKey: "k" } } })).status, "RUNNING");
  });

  it("run keys are IST calendar periods whatever the server clock", () => {
    const lateUtc = new Date("2026-12-04T18:35:00.000Z"); // 00:05 IST on 5 Dec
    assert.equal(JOBS["daily-maintenance"].runKey(lateUtc), "2026-12-05");
    assert.equal(JOBS["biometric-sync"].runKey(lateUtc), "2026-12-05T00");
    assert.equal(JOBS["biometric-sync"].runKey(new Date("2026-12-04T18:29:59.000Z")), "2026-12-04T23");
  });

  it("npm job scripts run end to end (dry run: nothing claimed or written) and reject unknown jobs", () => {
    const tsx = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    for (const name of ["daily-maintenance", "biometric-sync"]) {
      const before = Date.now();
      const out = spawnSync(process.execPath, [tsx, "scripts/jobs/run-job.ts", name, "--dry-run"], { cwd: process.cwd(), encoding: "utf8", timeout: 120_000 });
      assert.equal(out.status, 0, `${name}: ${out.stderr.slice(0, 400)}`);
      const result = JSON.parse(out.stdout.slice(out.stdout.indexOf("{"))) as { status: string; dryRun: boolean; summary: Record<string, unknown> };
      assert.equal(result.status, "SUCCEEDED");
      assert.equal(result.dryRun, true);
      assert.ok(Date.now() - before < 120_000);
    }
    const bad = spawnSync(process.execPath, [tsx, "scripts/jobs/run-job.ts", "drop-tables"], { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 });
    assert.equal(bad.status, 2);
  });
});

describe("OPS-01 access sweep (expired memberships lock out)", () => {
  it("locks expired and unpaid members, unlocks renewed ones, keeps SUSPENDED sticky, and counts each change once under overlap", async () => {
    const expired = await member("expired", { end: -1 });
    const unpaid = await member("unpaid", { end: 20, paid: false });
    const fine = await member("fine", { end: 20 });
    const suspended = await member("suspended", { end: -5, accessStatus: "SUSPENDED" });
    const renewed = await member("renewed", { end: 25, accessStatus: "LOCKED_OUT" });
    const now = new Date();
    // Two overlapping sweeps (e.g. cron + manual trigger): compare-and-set means each change lands once.
    const [r1, r2] = await Promise.all([sweepAccessStatus({ dryRun: false, now }, [gymId]), sweepAccessStatus({ dryRun: false, now }, [gymId])]);
    const status = async (id: string) => (await prisma.member.findUniqueOrThrow({ where: { id }, select: { accessStatus: true } })).accessStatus;
    assert.equal(await status(expired), "LOCKED_OUT");
    assert.equal(await status(unpaid), "LOCKED_OUT");
    assert.equal(await status(fine), "ACTIVE");
    assert.equal(await status(suspended), "SUSPENDED");
    assert.equal(await status(renewed), "ACTIVE");
    const locked = r1[0]!.locked + r2[0]!.locked;
    const unlocked = r1[0]!.unlocked + r2[0]!.unlocked;
    assert.equal(locked, 2, "each lock-out is applied (and reported) exactly once");
    assert.equal(unlocked, 1);
    const dry = await sweepAccessStatus({ dryRun: true, now }, [gymId]);
    assert.equal(dry[0]!.locked + dry[0]!.unlocked, 0, "a settled gym has nothing left to change");
  });
});

describe("OPS-01 automated WhatsApp reminders", () => {
  const sent = (): Promise<SendResult> => Promise.resolve({ ok: true, status: "SENT", simulated: false, provider: "meta", messageId: `wamid.${randomUUID()}` });

  it("sends at most once per member per rolling 24 h, even across the IST midnight and under concurrency", async () => {
    const id = await member("remind", { end: 2 });
    let sends = 0;
    const send = () => { sends++; return sent(); };
    const at = new Date("2026-12-04T18:00:00.000Z"); // 23:30 IST
    const outcomes = await Promise.all([1, 2, 3].map(() => sendAutomatedNotification({ gymId, memberId: id, type: "EXPIRY_WARNING", now: at, send })));
    assert.equal(sends, 1);
    assert.equal(outcomes.filter((o) => o === "sent").length, 1);
    // 00:30 IST next day: a new IST date, but still inside 24 h of the last send.
    assert.equal(await sendAutomatedNotification({ gymId, memberId: id, type: "EXPIRED", now: new Date(at.getTime() + 60 * 60 * 1000), send }), "rate_limited");
    assert.equal(await sendAutomatedNotification({ gymId, memberId: id, type: "EXPIRY_WARNING", now: new Date(at.getTime() + 25 * 60 * 60 * 1000), send }), "sent");
    assert.equal(sends, 2);
    assert.equal(await prisma.notificationLog.count({ where: { memberId: id, status: "SENT" } }), 2);
  });

  it("a failed send frees its dedupe key so the same day can retry", async () => {
    const id = await member("retry", { end: 2 });
    const at = new Date("2026-12-06T04:00:00.000Z");
    const fail = (): Promise<SendResult> => Promise.resolve({ ok: false, status: "FAILED", simulated: false, provider: "meta", error: "timeout" });
    assert.equal(await sendAutomatedNotification({ gymId, memberId: id, type: "EXPIRY_WARNING", now: at, send: fail }), "failed");
    assert.equal(await sendAutomatedNotification({ gymId, memberId: id, type: "EXPIRY_WARNING", now: new Date(at.getTime() + 60_000), send: sent }), "sent");
  });

  it("with no WhatsApp provider configured nothing is sent or logged: SKIPPED_UNCONFIGURED", async (t) => {
    if (!whatsAppStatus().simulated) return t.skip("a real WhatsApp provider is configured; refusing to send live messages from a test");
    const id = await member("unconfigured", { end: 2 });
    const report = await runReminders({ dryRun: false, now: new Date() });
    assert.equal(report.status, "SKIPPED_UNCONFIGURED");
    const mine = report.gyms.find((g) => g.gymId === gymId);
    assert.ok(mine && mine.eligible >= 1, "the expiring member is still counted as eligible");
    assert.ok((mine.totals.would_send_EXPIRY_WARNING ?? 0) >= 1);
    assert.equal(await prisma.notificationLog.count({ where: { memberId: id } }), 0);
  });
});

/** Every audit action string the code can write, plus every one already stored. */
function auditActionCatalogue(dbActions: string[]): string[] {
  const found = new Set(dbActions);
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name)) for (const m of readFileSync(full, "utf8").matchAll(/action: ["']([A-Z][A-Z0-9_]{3,})["']/g)) found.add(m[1]!);
    }
  };
  walk(join(process.cwd(), "src"));
  return [...found].sort();
}

class Rollback extends Error {}

describe("OPS-02 append-only audit trail (PostgreSQL triggers)", () => {
  it("all four engine-level triggers are installed and enabled", async () => {
    const rows = await prisma.$queryRaw<{ tgname: string; tgenabled: string }[]>`SELECT tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('"AuditLog"'::regclass, '"PlatformAuditLog"'::regclass) ORDER BY tgname`;
    assert.deepEqual(rows.map((r) => r.tgname), ["audit_log_append_only", "audit_log_block_truncate", "platform_audit_log_append_only", "platform_audit_log_block_truncate"]);
    for (const r of rows) assert.equal(r.tgenabled, "O", `${r.tgname} must be enabled`);
  });

  it("rejects UPDATE, DELETE and TRUNCATE for every audit event type, at the engine level", async () => {
    const dbActions = (await prisma.$queryRaw<{ action: string }[]>`SELECT DISTINCT action FROM "AuditLog" UNION SELECT DISTINCT action FROM "PlatformAuditLog"`).map((r) => r.action);
    const actions = auditActionCatalogue(dbActions);
    assert.ok(actions.length >= 62, `catalogue has ${actions.length} audit event types`);
    const before = { audit: await prisma.auditLog.count(), platform: await prisma.platformAuditLog.count() };
    const refusals: string[] = [];

    await assert.rejects(prisma.$transaction(async (tx) => {
      const attempt = async (label: string, sql: string, params: unknown[] = []) => {
        await tx.$executeRawUnsafe("SAVEPOINT probe");
        try {
          await tx.$executeRawUnsafe(sql, ...params);
          throw new Error(`${label} was NOT refused`);
        } catch (error) {
          const code = error instanceof Prisma.PrismaClientKnownRequestError ? String((error.meta as { code?: string } | undefined)?.code ?? error.code) : "";
          const message = error instanceof Error ? error.message : String(error);
          if (/NOT refused/.test(message)) throw error;
          assert.ok(/append-only/.test(message) || code === "42501", `${label}: unexpected error ${message.slice(0, 200)}`);
          refusals.push(label);
        } finally {
          await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT probe");
        }
      };
      for (const action of actions) {
        const audit = await tx.auditLog.create({ data: { action, entity: "OPS02_PROBE", details: "{}" }, select: { id: true } });
        const platform = await tx.platformAuditLog.create({ data: { action, actorEmail: "ops02-probe@aimrix.test" }, select: { id: true } });
        await attempt(`${action} AuditLog UPDATE`, `UPDATE "AuditLog" SET "details" = '{"tampered":true}' WHERE id = $1`, [audit.id]);
        await attempt(`${action} AuditLog DELETE`, `DELETE FROM "AuditLog" WHERE id = $1`, [audit.id]);
        await attempt(`${action} PlatformAuditLog UPDATE`, `UPDATE "PlatformAuditLog" SET "actorEmail" = 'attacker@example.com' WHERE id = $1`, [platform.id]);
        await attempt(`${action} PlatformAuditLog DELETE`, `DELETE FROM "PlatformAuditLog" WHERE id = $1`, [platform.id]);
      }
      await attempt("bulk AuditLog UPDATE", `UPDATE "AuditLog" SET "action" = 'X'`);
      await attempt("bulk AuditLog DELETE", `DELETE FROM "AuditLog"`);
      await attempt("bulk PlatformAuditLog DELETE", `DELETE FROM "PlatformAuditLog"`);
      await attempt("TRUNCATE AuditLog", `TRUNCATE "AuditLog"`);
      await attempt("TRUNCATE PlatformAuditLog", `TRUNCATE "PlatformAuditLog"`);
      // Deleting a member the trail points at would rewrite the trail (FK SET NULL): refused too.
      const victim = await tx.member.create({ data: { gymId, memberId: `OPS02-${run}`, fullName: "Probe", phoneNumber: `4${String(Date.now()).slice(-9)}` }, select: { id: true } });
      await tx.auditLog.create({ data: { gymId, memberId: victim.id, action: "MEMBER_CREATED", entity: "OPS02_PROBE" } });
      await attempt("member delete through FK", `DELETE FROM "Member" WHERE id = $1`, [victim.id]);
      throw new Rollback();
    }, { timeout: 120_000, maxWait: 15_000 }), Rollback);

    assert.equal(refusals.length, actions.length * 4 + 6);
    assert.deepEqual({ audit: await prisma.auditLog.count(), platform: await prisma.platformAuditLog.count() }, before, "probe rows rolled back; no stored row changed");
  });

  it("the Prisma client cannot change or remove audit rows either", async () => {
    const row = await prisma.auditLog.findFirst({ select: { id: true } });
    assert.ok(row);
    await assert.rejects(prisma.auditLog.update({ where: { id: row.id }, data: { details: "{}" } }), /append-only/);
    await assert.rejects(prisma.auditLog.deleteMany({ where: { id: row.id } }), /append-only/);
    const platform = await prisma.platformAuditLog.findFirst({ select: { id: true } });
    assert.ok(platform);
    await assert.rejects(prisma.platformAuditLog.delete({ where: { id: platform.id } }), /append-only/);
  });
});

import type { Gym, NotificationType } from "@prisma/client";
import { istStartOfDay } from "@/shared/ist-date";
import { prisma } from "@/backend/prisma";
import { publicPayUrl } from "@/backend/receipt-link";
import { istDayDiff, sendAutomatedNotification, type AutomatedOutcome } from "@/backend/notifications";
import { sendExpiryAlertWhatsApp, sendInactiveMemberNudgeWhatsApp, whatsAppStatus, type SendResult } from "@/backend/whatsapp";
import { log } from "@/backend/logger";
import type { JobContext } from "@/backend/jobs/job-run";

/**
 * Expiry / renewal reminders (existing behaviour, unchanged rules):
 *   T-5, T-2, T-0 (IST days to membership end) → EXPIRY_WARNING
 *   expired 1–3 days ago and not renewed        → EXPIRED
 *   inactive members (opt-in env flag)          → NUDGE
 * At most one automated alert per member per rolling 24 h.
 *
 * GATED: when no WhatsApp provider is configured, nothing is dispatched and no
 * NotificationLog rows are written — the step reports SKIPPED_UNCONFIGURED
 * with the number of members it *would* have messaged.
 */

const WARNING_DAYS = new Set([5, 2, 0]);
const EXPIRED_DAYS = new Set([-1, -2, -3]);
const DAY_MS = 24 * 60 * 60 * 1000;
const CONCURRENCY = 5;
const MAX_NUDGES_PER_GYM = 200;

interface Job {
  memberId: string;
  membershipId?: string;
  type: NotificationType;
  stage: string;
  run: () => Promise<SendResult>;
}

export interface RemindersReport {
  status: "SENT" | "SKIPPED_UNCONFIGURED" | "DRY_RUN";
  providers: string[];
  gyms: { gymId: string; eligible: number; totals: Record<string, number> }[];
}

/** Absolute public origin for links in messages; jobs run outside a request, so it must come from env. */
function appBaseUrl(): string | null {
  const v = process.env.APP_BASE_URL?.trim();
  return v ? v.replace(/\/+$/, "") : null;
}

async function runPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i]!);
    }
  });
  await Promise.all(lanes);
  return results;
}

async function expiryJobs(gym: Gym, now: Date, baseUrl: string | null): Promise<Job[]> {
  const memberships = await prisma.membership.findMany({
    where: {
      gymId: gym.id,
      member: { isArchived: false },
      endDate: { gte: new Date(now.getTime() - 4 * DAY_MS), lte: new Date(now.getTime() + 6 * DAY_MS) },
    },
    include: {
      plan: true,
      member: {
        select: { id: true, fullName: true, phoneNumber: true, memberships: { select: { id: true, endDate: true } } },
      },
    },
  });

  const jobs: Job[] = [];
  const seen = new Set<string>();
  for (const m of memberships) {
    // Only the member's latest membership counts; a later one means they renewed.
    const renewed = m.member.memberships.some((o) => o.id !== m.id && o.endDate > m.endDate);
    if (renewed || seen.has(m.member.id)) continue;
    const daysRemaining = istDayDiff(now, m.endDate);
    let type: NotificationType;
    if (WARNING_DAYS.has(daysRemaining)) type = "EXPIRY_WARNING";
    else if (EXPIRED_DAYS.has(daysRemaining)) type = "EXPIRED";
    else continue;
    seen.add(m.member.id);

    let payLink: string | null = null;
    if (gym.upiId && baseUrl) {
      try {
        payLink = publicPayUrl(baseUrl, m.id);
      } catch (err) {
        log.error("job.reminders", "Pay link unavailable", err);
      }
    }
    const planName = m.plan?.name ?? "membership";
    jobs.push({
      memberId: m.member.id,
      membershipId: m.id,
      type,
      stage: daysRemaining >= 0 ? `T-${daysRemaining}` : `T+${-daysRemaining}`,
      run: () => sendExpiryAlertWhatsApp(m.member.phoneNumber, m.member.fullName, daysRemaining, payLink, planName, { gymName: gym.name }),
    });
  }
  return jobs;
}

async function nudgeJobs(gym: Gym, now: Date, exclude: Set<string>): Promise<Job[]> {
  if (process.env.WHATSAPP_ENABLE_INACTIVE_NUDGES !== "true") return [];
  const thresholdDays = Math.max(3, Number.parseInt(process.env.INACTIVE_NUDGE_DAYS ?? "7", 10) || 7);
  const cutoff = new Date(now.getTime() - thresholdDays * DAY_MS);
  const members = await prisma.member.findMany({
    where: {
      gymId: gym.id,
      isArchived: false,
      memberships: { some: { startDate: { lte: cutoff }, endDate: { gte: istStartOfDay(now) } } },
      attendances: { none: { checkIn: { gte: cutoff } } },
      notifications: { none: { type: "NUDGE", status: "SENT", sentAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } } },
    },
    select: {
      id: true,
      fullName: true,
      phoneNumber: true,
      createdAt: true,
      attendances: { orderBy: { checkIn: "desc" }, take: 1, select: { checkIn: true } },
    },
    take: MAX_NUDGES_PER_GYM,
  });
  return members
    .filter((m) => !exclude.has(m.id))
    .map((m) => {
      const lastSeenDays = Math.max(thresholdDays, istDayDiff(m.attendances[0]?.checkIn ?? m.createdAt, now));
      return {
        memberId: m.id,
        type: "NUDGE" as const,
        stage: `inactive-${lastSeenDays}d`,
        run: () => sendInactiveMemberNudgeWhatsApp(m.phoneNumber, m.fullName, lastSeenDays, { gymName: gym.name }),
      };
    });
}

export async function runReminders(ctx: JobContext): Promise<RemindersReport> {
  const wa = whatsAppStatus();
  const configured = !wa.simulated;
  const status: RemindersReport["status"] = ctx.dryRun ? "DRY_RUN" : configured ? "SENT" : "SKIPPED_UNCONFIGURED";
  const baseUrl = appBaseUrl();
  const gyms = await prisma.gym.findMany({ where: { isActive: true } });
  const report: RemindersReport = { status, providers: wa.providers, gyms: [] };

  for (const gym of gyms) {
    try {
      const expiry = await expiryJobs(gym, ctx.now, baseUrl);
      const nudges = await nudgeJobs(gym, ctx.now, new Set(expiry.map((j) => j.memberId)));
      const jobs = [...expiry, ...nudges];
      const totals: Record<string, number> = {};
      if (ctx.dryRun || !configured) {
        // No provider (or dry run): nothing is sent and nothing is logged as sent.
        for (const j of jobs) totals[`would_send_${j.type}`] = (totals[`would_send_${j.type}`] ?? 0) + 1;
      } else {
        const outcomes = await runPool(jobs, CONCURRENCY, async (j): Promise<AutomatedOutcome> => {
          try {
            return await sendAutomatedNotification({ gymId: gym.id, memberId: j.memberId, membershipId: j.membershipId, type: j.type, now: ctx.now, send: j.run });
          } catch (err) {
            log.error("job.reminders", "Dispatch failed", err, { memberId: j.memberId });
            return "failed";
          }
        });
        for (const o of outcomes) totals[o] = (totals[o] ?? 0) + 1;
      }
      report.gyms.push({ gymId: gym.id, eligible: jobs.length, totals });
    } catch (err) {
      log.error("job.reminders", "Gym failed", err, { gymId: gym.id });
      report.gyms.push({ gymId: gym.id, eligible: 0, totals: { error: 1 } });
    }
  }
  return report;
}

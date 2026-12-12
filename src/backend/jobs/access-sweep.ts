import { prisma } from "@/backend/prisma";
import { derivedAccessStatus, evaluateAccess } from "@/shared/access";
import { accessMemberInclude, enqueueAccessCommands } from "@/backend/devices";
import { log } from "@/backend/logger";
import type { JobContext } from "@/backend/jobs/job-run";
import { slotAccessOptions } from "@/backend/slot-access";
import { isFeatureEnabled } from "@/backend/feature-flags";

const BATCH = 500;
const COMMAND_MAX_ATTEMPTS = 5;

export interface SweepGymReport {
  gymId: string;
  scanned: number;
  locked: number;
  unlocked: number;
  commandsQueued: number;
  errors: number;
}

/**
 * Daily expiry / dues sweep: members whose plan expired (or who owe dues) move
 * ACTIVE → LOCKED_OUT, renewed/paid members move back to ACTIVE (SUSPENDED is
 * a sticky manual override). Changed members get their device access group
 * queued. Members are processed in id-ordered batches so memory stays flat,
 * and one member's failure never stops the sweep. Active gyms only.
 * `onlyGymIds` narrows the sweep (tests); the scheduled job always sweeps every gym.
 */
export async function sweepAccessStatus(ctx: JobContext, onlyGymIds?: string[]): Promise<SweepGymReport[]> {
  const reports: SweepGymReport[] = [];
  const gyms = await prisma.gym.findMany({ where: { isActive: true, ...(onlyGymIds ? { id: { in: onlyGymIds } } : {}) }, select: { id: true }, orderBy: { id: "asc" } });
  for (const gym of gyms) {
    const slotOptions = await slotAccessOptions(gym.id);
    const r: SweepGymReport = { gymId: gym.id, scanned: 0, locked: 0, unlocked: 0, commandsQueued: 0, errors: 0 };
    let cursor: string | undefined;
    for (;;) {
      const members = await prisma.member.findMany({
        where: { gymId: gym.id, isArchived: false, OR: [{ biometricId: { not: null } }, { accessStatus: { not: "ACTIVE" } }, { memberships: { some: {} } }] },
        include: accessMemberInclude,
        orderBy: { id: "asc" },
        take: BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (!members.length) break;
      cursor = members[members.length - 1]!.id;
      for (const m of members) {
        r.scanned++;
        try {
          const next = derivedAccessStatus(m.accessStatus, evaluateAccess(m, ctx.now, slotOptions));
          if (next === m.accessStatus) continue;
          if (!ctx.dryRun) {
            // Compare-and-set: staff may have suspended (or reinstated) this member since the batch
            // was read. Never overwrite that with a stale decision; the next sweep re-evaluates.
            const changed = await prisma.member.updateMany({ where: { id: m.id, accessStatus: m.accessStatus }, data: { accessStatus: next } });
            if (!changed.count) continue;
          }
          if (next === "LOCKED_OUT") r.locked++;
          else if (next === "ACTIVE") r.unlocked++;
          if (ctx.dryRun) continue;
          r.commandsQueued += await enqueueAccessCommands(m, next !== "ACTIVE");
        } catch (err) {
          r.errors++;
          log.error("job.access-sweep", "Member sweep failed", err, { memberId: m.id, gymId: gym.id });
        }
      }
      if (members.length < BATCH) break;
    }
    reports.push(r);
  }
  return reports;
}

/**
 * Re-queues device access commands whose latest attempt FAILED or exhausted
 * its retries (device was offline / rejected it), so a gate never stays out
 * of sync with a member's status. Only the most recent command per member and
 * device counts, so a member is re-queued at most once per failure.
 */
export async function retryFailedDeviceCommands(ctx: JobContext): Promise<{ membersRequeued: number; commandsQueued: number; errors: number }> {
  const since = new Date(ctx.now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const rows = await prisma.$queryRaw<{ memberId: string; status: string; attempts: number }[]>`
    SELECT DISTINCT ON ("memberId", "deviceId") "memberId", "status", "attempts"
    FROM "DeviceCommand"
    WHERE "memberId" IS NOT NULL AND "createdAt" >= ${since}
    ORDER BY "memberId", "deviceId", "id" DESC`;
  const memberIds = [...new Set(rows.filter((c) => c.status === "FAILED" || (c.status !== "SUCCESS" && c.status !== "CANCELLED" && c.attempts >= COMMAND_MAX_ATTEMPTS)).map((c) => c.memberId))];

  let commandsQueued = 0;
  let errors = 0;
  const enabledByGym = new Map<string, boolean>();
  if (!ctx.dryRun) {
    for (const memberId of memberIds) {
      try {
        const m = await prisma.member.findUnique({ where: { id: memberId }, include: accessMemberInclude });
        if (!m || m.isArchived) continue;
        let enabled = enabledByGym.get(m.gymId);
        if (enabled === undefined) { enabled = await isFeatureEnabled(m.gymId, "biometric_sync"); enabledByGym.set(m.gymId, enabled); }
        if (!enabled) continue;
        commandsQueued += await enqueueAccessCommands(m, m.accessStatus !== "ACTIVE");
      } catch (err) {
        errors++;
        log.error("job.device-retry", "Re-queue failed", err, { memberId });
      }
    }
  }
  return { membersRequeued: memberIds.length, commandsQueued, errors };
}

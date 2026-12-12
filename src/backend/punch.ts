import { log } from "@/backend/logger";
import { Prisma, type BiometricDevice } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { evaluateAccess, type AccessDecision, type CheckInType, type VerifiedStatus } from "@/shared/access";
import type { AccessMemberRecord } from "@/backend/devices";
import { membersForDevicePunches } from "@/backend/roaming";
import { istDateKey } from "@/shared/time";
import { writeAudit } from "@/backend/audit";
import { slotAccessOptions } from "@/backend/slot-access";

/** A second IN within this window is treated as a duplicate tap, not a toggle. */
/** Repeat AUTO taps within this window are one gate event (live punches and bulk imports alike). */
export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
/** Open sessions older than this are not closed by a later punch. */
const MAX_SESSION_MS = 20 * 60 * 60 * 1000;
/** Punches older than this are historical backfill: recorded, but never used to deny/lock. */
const BACKFILL_AGE_MS = 24 * 60 * 60 * 1000;

export type PunchDirectionMode = "IN" | "OUT" | "AUTO";

export type GatePunchOutcome = "ALLOWED_IN" | "CHECKED_OUT" | "DENIED" | "DUPLICATE" | "IGNORED";

export interface GatePunchResult {
  outcome: GatePunchOutcome;
  verifiedStatus: VerifiedStatus | null;
  decision: AccessDecision | null;
  attendanceId?: string;
}

export interface GatePunchInput {
  gymId: string;
  member: AccessMemberRecord;
  at: Date;
  /**
   * IN / OUT when the source knows the direction (ADMS check-out status codes).
   * AUTO: a single-reader lane — IN, or OUT when the member is already inside.
   */
  direction: PunchDirectionMode;
  checkInType: CheckInType;
  deviceSerial: string | null;
  externalId: string | null;
  now?: Date;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

async function openSession(memberId: string, at: Date) {
  return prisma.attendance.findFirst({
    where: {
      memberId,
      verifiedStatus: "ALLOWED",
      punchDirection: "IN",
      checkOut: null,
      checkIn: { lte: at, gte: new Date(at.getTime() - MAX_SESSION_MS) },
    },
    orderBy: { checkIn: "desc" },
    select: { id: true, checkIn: true },
  });
}

/**
 * Records one gate event with access verification, idempotency and
 * check-in/check-out pairing. Denied attempts are stored as closed
 * Attendance rows with a REJECTED_* status so they never count as "inside".
 */
export async function recordGatePunch(input: GatePunchInput): Promise<GatePunchResult> {
  const { gymId, member, at, checkInType, deviceSerial, externalId } = input;
  const now = input.now ?? new Date();

  if (externalId) {
    const seen = await prisma.attendance.findUnique({
      where: { gymId_externalId: { gymId, externalId } },
      select: { id: true },
    });
    if (seen) return { outcome: "DUPLICATE", verifiedStatus: null, decision: null, attendanceId: seen.id };
  }

  const session = await openSession(member.id, at);

  if (input.direction === "OUT" || (input.direction === "AUTO" && session)) {
    if (!session) return { outcome: "IGNORED", verifiedStatus: null, decision: null };
    if (input.direction === "AUTO" && at.getTime() - session.checkIn.getTime() < DUPLICATE_WINDOW_MS) {
      return { outcome: "DUPLICATE", verifiedStatus: "ALLOWED", decision: null, attendanceId: session.id };
    }
    await prisma.attendance.update({ where: { id: session.id }, data: { checkOut: at } });
    return { outcome: "CHECKED_OUT", verifiedStatus: "ALLOWED", decision: null, attendanceId: session.id };
  }

  if (session && at.getTime() - session.checkIn.getTime() < DUPLICATE_WINDOW_MS) {
    return { outcome: "DUPLICATE", verifiedStatus: "ALLOWED", decision: null, attendanceId: session.id };
  }

  const isBackfill = now.getTime() - at.getTime() > BACKFILL_AGE_MS;
  const slotOptions = !isBackfill ? await slotAccessOptions(gymId) : {};
  const decision = isBackfill ? null : evaluateAccess(member, at, slotOptions);
  const verifiedStatus: VerifiedStatus = decision ? decision.status : "ALLOWED";
  const allowed = verifiedStatus === "ALLOWED";

  try {
    const row = await prisma.attendance.create({
      data: {
        gymId,
        memberId: member.id,
        checkIn: at,
        // Denied attempts are closed immediately so they never look "inside".
        checkOut: allowed ? null : at,
        date: istDateKey(at),
        checkInType,
        punchDirection: "IN",
        deviceSerial,
        verifiedStatus,
        externalId,
      },
      select: { id: true },
    });

    if (!allowed && decision) {
      await writeAudit(prisma, {
        gymId,
        action: "GATE_ENTRY_DENIED",
        memberId: member.id,
        entity: "Attendance",
        entityId: row.id,
        details: {
          status: verifiedStatus,
          reason: decision.reason,
          balance: decision.balance,
          via: checkInType,
          deviceSerial,
          at: at.toISOString(),
        },
      });
    }

    return { outcome: allowed ? "ALLOWED_IN" : "DENIED", verifiedStatus, decision, attendanceId: row.id };
  } catch (err) {
    if (isUniqueViolation(err)) return { outcome: "DUPLICATE", verifiedStatus: null, decision: null };
    throw err;
  }
}

// ─── Device batches (ADMS push + LAN bridge) ────────────────

export interface DevicePunch {
  pin?: string | null;
  card?: string | null;
  at: Date;
  /** Raw timestamp string used in the idempotency key. */
  rawTimestamp: string;
  direction: PunchDirectionMode;
}

export interface DevicePunchResult {
  pin: string | null;
  card: string | null;
  at: string;
  outcome: GatePunchOutcome | "UNKNOWN_MEMBER" | "ERROR";
  allowed: boolean;
  verifiedStatus: VerifiedStatus | null;
  reason: string | null;
  memberId: string | null;
}

/**
 * Processes a batch from one device. Members are matched by `biometricId`
 * (PIN) or `accessCardNo` strictly within the device's gym.
 */
export async function processDevicePunches(
  device: Pick<BiometricDevice, "gymId" | "serialNumber">,
  punches: DevicePunch[],
  source: "ADMS" | "BRIDGE",
): Promise<{ results: DevicePunchResult[]; deniedMemberIds: string[] }> {
  const pins = [...new Set(punches.map((p) => p.pin).filter((v): v is string => Boolean(v)))];
  const cards = [...new Set(punches.map((p) => p.card).filter((v): v is string => Boolean(v)))];

  // Local members first; roaming members of sibling branches for unmatched PINs/cards.
  const { byPin, byCard } = await membersForDevicePunches(device.gymId, pins, cards);

  const results: DevicePunchResult[] = [];
  const denied = new Set<string>();
  const sorted = [...punches].sort((a, b) => a.at.getTime() - b.at.getTime());

  for (const p of sorted) {
    const member = (p.pin && byPin.get(p.pin)) || (p.card && byCard.get(p.card)) || null;
    const base = { pin: p.pin ?? null, card: p.card ?? null, at: p.at.toISOString() };
    if (!member) {
      results.push({ ...base, outcome: "UNKNOWN_MEMBER", allowed: false, verifiedStatus: null, reason: "No member with this PIN/card", memberId: null });
      continue;
    }
    try {
      const r = await recordGatePunch({
        gymId: device.gymId,
        member,
        at: p.at,
        direction: p.direction,
        checkInType: "BIOMETRIC",
        deviceSerial: device.serialNumber,
        externalId: `${source}:${device.serialNumber}:${p.pin ?? `card-${p.card}`}:${p.rawTimestamp}`,
      });
      if (r.outcome === "DENIED") denied.add(member.id);
      results.push({
        ...base,
        outcome: r.outcome,
        allowed: r.outcome !== "DENIED",
        verifiedStatus: r.verifiedStatus,
        reason: r.decision?.reason ?? null,
        memberId: member.id,
      });
    } catch (err) {
      log.error("lib.punch", `failed for ${device.serialNumber} pin=${p.pin ?? "-"}`, err);
      results.push({ ...base, outcome: "ERROR", allowed: false, verifiedStatus: null, reason: "Processing error", memberId: member.id });
    }
  }
  return { results, deniedMemberIds: [...denied] };
}

import { log } from "@/backend/logger";
import { randomBytes } from "node:crypto";
import type { BiometricDevice, Prisma } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { derivedAccessStatus, evaluateAccess, type AccessDecision, type AccessStatus } from "@/shared/access";
import { userInfoCommand } from "@/backend/adms";
import { hmac, safeEqual } from "@/backend/signing";
import { clientIp } from "@/backend/client-ip";
import { slotAccessOptions } from "@/backend/slot-access";

/** A device is "online" when it has polled within this window. */
export const DEVICE_ONLINE_WINDOW_MS = 3 * 60 * 1000;
const HEARTBEAT_WRITE_INTERVAL_MS = 30 * 1000;
const COMMAND_RESEND_AFTER_MS = 10 * 60 * 1000;
const COMMAND_MAX_ATTEMPTS = 5;
const COMMANDS_PER_POLL = 20;

/** Device access groups. The LOCKED group must be set up on the device with a no-access time zone. */
export function accessGroups(): { active: number; locked: number } {
  const active = Number.parseInt(process.env.ADMS_ACTIVE_GROUP ?? "1", 10);
  const locked = Number.parseInt(process.env.ADMS_LOCKED_GROUP ?? "2", 10);
  return { active: Number.isFinite(active) ? active : 1, locked: Number.isFinite(locked) ? locked : 2 };
}

/** Prisma include giving evaluateAccess everything it needs. */
export const accessMemberInclude = {
  assignedSlot: {
    select: {
      startMinuteIst: true,
      endMinuteIst: true,
      ladiesOnly: true,
      isActive: true,
    },
  },
  memberships: {
    orderBy: { endDate: "desc" },
    take: 5,
    select: {
      id: true,
      startDate: true,
      endDate: true,
      fee: true,
      admissionFee: true,
      discount: true,
      plan: { select: { name: true, fee: true } },
      allocations: { where: { payment: { isReversed: false } }, select: { amount: true } },
      freezes: { where: { status: "ACTIVE" }, select: { startDate: true, endDate: true, status: true } },
    },
  },
} satisfies Prisma.MemberInclude;

export type AccessMemberRecord = Prisma.MemberGetPayload<{ include: typeof accessMemberInclude }>;

export function isDeviceOnline(lastHeartbeatAt: Date | null, now = new Date()): boolean {
  return Boolean(lastHeartbeatAt && now.getTime() - lastHeartbeatAt.getTime() < DEVICE_ONLINE_WINDOW_MS);
}

export function generateDeviceKey(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Client IP that cannot be spoofed via X-Forwarded-For (see client-ip.ts).
 * Kept under its original name for existing callers.
 */
export function requestIp(headers: Headers): string | null {
  return clientIp(headers);
}

/**
 * Per-device ADMS push token, cryptographically bound to (gymId, deviceId)
 * and to the device's current key: "Rotate key" invalidates it. Devices put
 * it in their server path: https://<host>/adms/<token>/iclock/cdata?SN=…
 */
export function devicePushToken(device: Pick<BiometricDevice, "id" | "gymId" | "secretKey">): string {
  return hmac("device-push", `${device.gymId}:${device.id}:${device.secretKey ?? ""}`).slice(0, 32);
}

export type DeviceRefusal = "missing_serial" | "missing_credentials" | "unknown_device" | "disabled" | "ip_not_allowed" | "bad_key";

export type DeviceLookup = { ok: true; device: BiometricDevice } | { ok: false; reason: DeviceRefusal };

/**
 * Authenticates a device request. The serial number alone is NEVER enough:
 *  - ADMS firmware (`auth: "push-token"`) must present its per-device push token;
 *  - LAN bridge agents (`auth: "api-key"`) must present the device API key.
 * The device must be registered, enabled and belong to an active gym, and
 * when an IP lock is set the (trusted-proxy-resolved) client IP must match.
 */
export async function resolveDevice(
  serial: string | null,
  ip: string | null,
  opts: { auth: "push-token"; pushToken: string | null } | { auth: "api-key"; apiKey: string | null },
): Promise<DeviceLookup> {
  const sn = serial?.trim();
  if (!sn) return { ok: false, reason: "missing_serial" };
  const credential = opts.auth === "push-token" ? opts.pushToken?.trim() : opts.apiKey?.trim();
  if (!credential) return { ok: false, reason: "missing_credentials" };

  const found = await prisma.biometricDevice.findUnique({
    where: { serialNumber: sn },
    include: { gym: { select: { isActive: true } } },
  });
  if (!found) return { ok: false, reason: "unknown_device" };
  const { gym, ...device } = found;
  if (!device.isEnabled || !gym.isActive) return { ok: false, reason: "disabled" };

  const expected = opts.auth === "push-token" ? devicePushToken(device) : device.secretKey;
  if (!expected || !safeEqual(credential, expected)) return { ok: false, reason: "bad_key" };

  // IP lock: an unknown client IP cannot satisfy a configured lock.
  if (device.ipAddress && device.ipAddress.trim() !== ip) return { ok: false, reason: "ip_not_allowed" };

  const now = new Date();
  if (!device.lastHeartbeatAt || now.getTime() - device.lastHeartbeatAt.getTime() > HEARTBEAT_WRITE_INTERVAL_MS) {
    await prisma.biometricDevice.update({ where: { id: device.id }, data: { lastHeartbeatAt: now } });
    device.lastHeartbeatAt = now;
  }
  return { ok: true, device };
}

// ─── Command queue ──────────────────────────────────────────

/** Claims commands to deliver on a getrequest poll (pending, or sent but unacknowledged). */
export async function takeCommandsForDevice(deviceId: string): Promise<{ id: number; command: string }[]> {
  const now = new Date();
  const due = await prisma.deviceCommand.findMany({
    where: {
      deviceId,
      attempts: { lt: COMMAND_MAX_ATTEMPTS },
      OR: [
        { status: "PENDING" },
        { status: "SENT", sentAt: { lt: new Date(now.getTime() - COMMAND_RESEND_AFTER_MS) } },
      ],
    },
    orderBy: { id: "asc" },
    take: COMMANDS_PER_POLL,
    select: { id: true, command: true },
  });
  if (due.length) {
    await prisma.deviceCommand.updateMany({
      where: { id: { in: due.map((c) => c.id) } },
      data: { status: "SENT", sentAt: now, attempts: { increment: 1 } },
    });
  }
  return due;
}

/** Applies devicecmd acknowledgements. Return=0 means success on ZK firmware. */
export async function acknowledgeCommands(
  deviceId: string,
  replies: { id: number; returnCode: number }[],
): Promise<number> {
  let updated = 0;
  for (const r of replies) {
    const res = await prisma.deviceCommand.updateMany({
      where: { id: r.id, deviceId, status: { in: ["SENT", "PENDING"] } },
      data: { status: r.returnCode === 0 ? "SUCCESS" : "FAILED", returnCode: r.returnCode, completedAt: new Date() },
    });
    updated += res.count;
  }
  return updated;
}

/** Queues a USERINFO update for one member on every enabled device of the gym. */
export async function enqueueAccessCommands(
  member: {
    id: string;
    gymId: string;
    fullName: string;
    biometricId: string | null;
    accessCardNo: string | null;
    isRoamingAllowed?: boolean;
  },
  locked: boolean,
  onlyDeviceId?: string,
): Promise<number> {
  if (!member.biometricId) return 0;

  // Home branch, plus — for roaming members — every sibling branch where the
  // PIN is not already enrolled for a local member.
  let gymIds = [member.gymId];
  if (member.isRoamingAllowed) {
    const home = await prisma.gym.findUnique({ where: { id: member.gymId }, select: { organizationId: true } });
    if (home?.organizationId) {
      const siblings = await prisma.gym.findMany({
        where: { organizationId: home.organizationId, isActive: true, id: { not: member.gymId } },
        select: { id: true },
      });
      const clashes = await prisma.member.findMany({
        where: { gymId: { in: siblings.map((g) => g.id) }, biometricId: member.biometricId },
        select: { gymId: true },
      });
      const blocked = new Set(clashes.map((c) => c.gymId));
      gymIds = gymIds.concat(siblings.map((g) => g.id).filter((id) => !blocked.has(id)));
    }
  }

  const devices = await prisma.biometricDevice.findMany({
    where: { gymId: { in: gymIds }, isEnabled: true, ...(onlyDeviceId ? { id: onlyDeviceId } : {}) },
    select: { id: true, gymId: true },
  });
  if (!devices.length) return 0;

  const groups = accessGroups();
  const command = userInfoCommand({
    pin: member.biometricId,
    name: member.fullName,
    card: member.accessCardNo,
    group: locked ? groups.locked : groups.active,
  });

  await prisma.$transaction(async (tx) => {
    // Newer state supersedes anything still queued for this member.
    await tx.deviceCommand.updateMany({
      where: { memberId: member.id, deviceId: { in: devices.map((d) => d.id) }, status: { in: ["PENDING", "SENT"] } },
      data: { status: "CANCELLED", completedAt: new Date() },
    });
    await tx.deviceCommand.createMany({
      data: devices.map((d) => ({ gymId: d.gymId, deviceId: d.id, memberId: member.id, command })),
    });
  });
  return devices.length;
}

export interface AccessSyncResult {
  accessStatus: AccessStatus;
  changed: boolean;
  queued: number;
  decision: AccessDecision;
}

/**
 * Re-evaluates a member's entitlement, updates `accessStatus`
 * (ACTIVE ⇄ LOCKED_OUT; SUSPENDED is sticky) and, when it changed or `force`
 * is set, pushes the matching access group to the gym's devices.
 */
export async function syncMemberAccess(
  memberId: string,
  opts: { force?: boolean; now?: Date } = {},
): Promise<AccessSyncResult | null> {
  const member = await prisma.member.findUnique({ where: { id: memberId }, include: accessMemberInclude });
  if (!member) return null;

  const decision = evaluateAccess(member, opts.now ?? new Date(), await slotAccessOptions(member.gymId));
  const next = derivedAccessStatus(member.accessStatus, decision);
  const changed = next !== member.accessStatus;
  if (changed) {
    await prisma.member.update({ where: { id: member.id }, data: { accessStatus: next } });
  }

  let queued = 0;
  if ((changed || opts.force) && member.biometricId) {
    queued = await enqueueAccessCommands(member, next !== "ACTIVE");
  }
  return { accessStatus: next, changed, queued, decision };
}

/** Never-throwing wrapper for use in `after()` callbacks. */
export async function syncMemberAccessSafely(memberId: string, opts: { force?: boolean } = {}): Promise<void> {
  try {
    await syncMemberAccess(memberId, opts);
  } catch (err) {
    log.error("lib.devices", `sync failed for member ${memberId}`, err);
  }
}

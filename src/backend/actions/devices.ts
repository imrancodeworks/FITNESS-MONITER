"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { controlDb } from "@/backend/prisma";
import { companySchemasEnabled } from "@/backend/tenancy/context";
import { locate } from "@/backend/tenancy/registry";
import { prisma } from "@/backend/prisma";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { enqueueAccessCommands, generateDeviceKey, syncMemberAccess } from "@/backend/devices";
import { derivedAccessStatus, evaluateAccess } from "@/shared/access";
import { slotAccessOptions } from "@/backend/slot-access";
import { accessMemberInclude } from "@/backend/devices";
import { audit } from "@/backend/audit";
import { assertFeatureForAction } from "@/backend/feature-flags";

export interface FormState {
  ok?: boolean;
  error?: string;
  message?: string;
}

function text(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

const deviceSchema = z.strictObject({
  serialNumber: z.string().regex(/^[A-Za-z0-9_-]{4,40}$/, "Serial number: 4–40 letters, digits, - or _"),
  deviceName: z.string().min(2, "Give the device a name").max(60),
  deviceModel: z.string().max(80),
  ipAddress: z.union([z.literal(""), z.ipv4("Enter a valid IPv4 address"), z.ipv6("Enter a valid IP address")]),
});

export async function addDevice(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await requireCapability("devices.manage");
  const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "biometric_sync");
  const parsed = deviceSchema.safeParse({
    serialNumber: text(fd, "serialNumber").toUpperCase(),
    deviceName: text(fd, "deviceName"),
    deviceModel: text(fd, "deviceModel"),
    ipAddress: text(fd, "ipAddress"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid device details" };

  // Devices identify themselves by serial number alone, so it must be unique across companies.
  if (companySchemasEnabled() && ((await locate("BiometricDevice", "serialNumber", parsed.data.serialNumber)) || (await controlDb.biometricDevice.findUnique({ where: { serialNumber: parsed.data.serialNumber }, select: { id: true } })))) {
    return { error: "A device with this serial number is already registered." };
  }

  try {
    await prisma.biometricDevice.create({
      data: {
        gymId: gym.id,
        serialNumber: parsed.data.serialNumber,
        deviceName: parsed.data.deviceName,
        deviceModel: parsed.data.deviceModel || null,
        ipAddress: parsed.data.ipAddress || null,
        secretKey: generateDeviceKey(),
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "A device with this serial number is already registered." };
    }
    throw err;
  }
  await audit({
    gymId: gym.id,
    action: "DEVICE_REGISTERED",
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "BiometricDevice",
    entityId: parsed.data.serialNumber,
    after: { serialNumber: parsed.data.serialNumber, deviceName: parsed.data.deviceName, ipAddress: parsed.data.ipAddress || null },
  });
  revalidatePath("/attendance");
  return { ok: true, message: `${parsed.data.deviceName} registered. Set its ADMS server path from the device card.` };
}

async function ownDevice(deviceId: string) {
  const ctx = await requireCapability("devices.manage");
  const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "biometric_sync");
  const device = await prisma.biometricDevice.findFirst({ where: { id: deviceId, gymId: gym.id } });
  if (!device) throw new Error("Device not found");
  return { ctx, gym, device };
}

export async function toggleDevice(deviceId: string): Promise<void> {
  const { ctx, gym, device } = await ownDevice(deviceId);
  await prisma.biometricDevice.update({ where: { id: device.id }, data: { isEnabled: !device.isEnabled } });
  await audit({
    gymId: gym.id,
    action: device.isEnabled ? "DEVICE_DISABLED" : "DEVICE_ENABLED",
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "BiometricDevice",
    entityId: device.id,
  });
  revalidatePath("/attendance");
}

/** Rotates the bridge API key — which also changes the device's ADMS push token. */
export async function rotateDeviceKey(deviceId: string): Promise<void> {
  const { ctx, gym, device } = await ownDevice(deviceId);
  await prisma.biometricDevice.update({ where: { id: device.id }, data: { secretKey: generateDeviceKey() } });
  await audit({
    gymId: gym.id,
    action: "DEVICE_KEY_ROTATED",
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "BiometricDevice",
    entityId: device.id,
  });
  revalidatePath("/attendance");
}

/** Queues every enrolled member's current access group onto one device. */
export async function pushAccessListToDevice(deviceId: string): Promise<void> {
  const { ctx, gym, device } = await ownDevice(deviceId);
  const members = await prisma.member.findMany({
    where: { gymId: gym.id, biometricId: { not: null } },
    include: accessMemberInclude,
  });
  const now = new Date();
  const slotOptions = await slotAccessOptions(gym.id);
  let statusChanges = 0;
  for (const m of members) {
    const status = derivedAccessStatus(m.accessStatus, evaluateAccess(m, now, slotOptions));
    if (status !== m.accessStatus) {
      statusChanges++;
      await prisma.member.update({ where: { id: m.id }, data: { accessStatus: status } });
    }
    await enqueueAccessCommands(m, status !== "ACTIVE", device.id);
  }
  await audit({
    gymId: gym.id,
    action: "DEVICE_ACCESS_LIST_PUSHED",
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "BiometricDevice",
    entityId: device.id,
    after: { members: members.length, statusChanges },
  });
  revalidatePath("/attendance");
}

// ─── Member access settings ─────────────────────────────────

export async function updateMemberAccess(memberId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await requireCapability("desk.operate");
  const gym = await getCurrentGym();
  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId: gym.id },
    select: { id: true, accessStatus: true, biometricId: true, accessCardNo: true, isRoamingAllowed: true },
  });
  if (!member) return { error: "Member not found" };

  const biometricId = text(fd, "biometricId");
  const accessCardNo = text(fd, "accessCardNo");
  const suspended = fd.get("suspended") === "on";
  const roaming = fd.get("isRoamingAllowed") === "on";

  if (biometricId && !/^\d{1,9}$/.test(biometricId)) return { error: "Device PIN must be 1–9 digits (as enrolled on the device)." };
  if (accessCardNo && !/^[A-Za-z0-9]{4,20}$/.test(accessCardNo)) return { error: "Card number must be 4–20 letters or digits." };

  // Roaming members' PIN / card must be unique across the whole chain, so a
  // punch at any branch resolves to exactly one person.
  if (roaming && (biometricId || accessCardNo)) {
    const home = await prisma.gym.findUnique({ where: { id: gym.id }, select: { organizationId: true } });
    if (home?.organizationId) {
      const clash = await prisma.member.findFirst({
        where: {
          id: { not: member.id },
          gym: { organizationId: home.organizationId },
          OR: [...(biometricId ? [{ biometricId }] : []), ...(accessCardNo ? [{ accessCardNo }] : [])],
        },
        select: { fullName: true, gym: { select: { name: true } } },
      });
      if (clash) {
        return { error: `Roaming needs a chain-wide unique PIN/card — already used by ${clash.fullName} at ${clash.gym.name}.` };
      }
    }
  }

  // Suspension is a manual override; lifting it lets the rules decide again.
  const accessStatus = suspended ? "SUSPENDED" : member.accessStatus === "SUSPENDED" ? "ACTIVE" : member.accessStatus;

  try {
    await prisma.member.update({
      where: { id: member.id },
      data: { biometricId: biometricId || null, accessCardNo: accessCardNo || null, accessStatus, isRoamingAllowed: roaming },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "That PIN or card number is already assigned to another member." };
    }
    throw err;
  }

  await audit({
    gymId: gym.id,
    action: "MEMBER_ACCESS_UPDATED",
    actor: { userId: ctx.userId, role: ctx.role },
    memberId: member.id,
    entity: "Member",
    entityId: member.id,
    before: { biometricId: member.biometricId, accessCardNo: member.accessCardNo, accessStatus: member.accessStatus, isRoamingAllowed: member.isRoamingAllowed },
    after: { biometricId: biometricId || null, accessCardNo: accessCardNo || null, accessStatus, isRoamingAllowed: roaming },
  });
  const sync = await syncMemberAccess(member.id, { force: true });
  revalidatePath(`/members/${member.id}`);
  revalidatePath("/attendance");
  return {
    ok: true,
    message:
      sync && sync.queued > 0
        ? `Saved. Access update queued for ${sync.queued} device${sync.queued === 1 ? "" : "s"}.`
        : "Saved.",
  };
}

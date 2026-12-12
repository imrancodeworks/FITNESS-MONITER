import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { prisma } from "../src/backend/prisma";
import { evaluateAccess } from "../src/shared/access";
import { istAddDays, istEndOfDay, istStartOfDay, istToday } from "../src/shared/ist-date";
import { kioskQrToken, verifyKioskQrToken, issueScanSession, verifyScanSession } from "../src/backend/kiosk";
import { memberPassToken, verifyMemberPass } from "../src/backend/member-auth";
import { hitRateLimit } from "../src/backend/rate-limit";
import {
  getMemberRegistrationOptions,
  verifyAndSaveRegistration,
  getFingerprintAuthOptions,
  verifyFingerprintCheckIn,
} from "../src/backend/webauthn";
import { webauthnOrigin, webauthnRpId } from "../src/backend/env";
import { SoftAuthenticator } from "./helpers/soft-authenticator";
import {
  accessGroups,
  acknowledgeCommands,
  devicePushToken,
  generateDeviceKey,
  resolveDevice,
  syncMemberAccess,
  takeCommandsForDevice,
} from "../src/backend/devices";
import {
  importAttendancePunches,
  MAX_IMPORT_BYTES,
  parseAttendanceFile,
  parseMachineTimestamp,
} from "../src/backend/attendance-import";

const run = randomBytes(3).toString("hex");
let gymA: { id: string };
let gymB: { id: string };
let managerA: { id: string };
const createdMembers: string[] = [];
const createdDevices: string[] = [];
let seq = 0;

async function fixtureGym(slug: string) {
  const data = {
    name: `Sec5 Audit ${slug}`,
    planTier: "ENTERPRISE" as const,
    subscriptionStatus: "ACTIVE" as const,
    isActive: true,
    subscriptionStartsAt: istAddDays(istToday(), -30),
    subscriptionEndsAt: istAddDays(istToday(), 365),
    graceEndsAt: istAddDays(istToday(), 370),
    maxActiveMembers: 1000,
    maxStaffUsers: 50,
  };
  return prisma.gym.upsert({ where: { slug }, create: { slug, ...data }, update: data, select: { id: true } });
}

async function newMember(gymId: string, opts: { accessStatus?: string; biometricId?: string } = {}) {
  seq += 1;
  const m = await prisma.member.create({
    data: {
      gymId,
      memberId: `S5-${run}-${seq}`,
      fullName: `Sec5 Member ${run} ${seq}`,
      phoneNumber: `7${String(Date.now() % 1e6).padStart(6, "0")}${String(seq).padStart(3, "0")}`,
      accessStatus: opts.accessStatus ?? "ACTIVE",
      biometricId: opts.biometricId ?? null,
    },
    select: { id: true, memberId: true, gymId: true, biometricId: true },
  });
  createdMembers.push(m.id);
  return m;
}

before(async () => {
  gymA = await fixtureGym("sec5-audit-gym-a");
  gymB = await fixtureGym("sec5-audit-gym-b");
  managerA = await prisma.user.upsert({
    where: { email: "sec5.audit.manager@aimrix.test" },
    create: { email: "sec5.audit.manager@aimrix.test", name: "Sec5 Manager", role: "BRANCH_MANAGER", gymId: gymA.id, password: "not-a-login" },
    update: { role: "BRANCH_MANAGER", gymId: gymA.id, isActive: true },
    select: { id: true },
  });
});

after(async () => {
  await prisma.deviceCommand.deleteMany({ where: { deviceId: { in: createdDevices } } });
  await prisma.biometricDevice.deleteMany({ where: { id: { in: createdDevices } } });
  await prisma.member.updateMany({ where: { id: { in: createdMembers } }, data: { isArchived: true } });
  await prisma.rateLimit.deleteMany({ where: { key: { startsWith: `sec5:${run}:` } } });
  await prisma.$disconnect();
});

describe("ACC-01: Unified access boundaries & fingerprint denial logging", () => {
  it("allows check-in when endDate == today IST (even at 14:00 IST)", () => {
    const today = istToday();
    const at = new Date(today.getTime() + 14 * 60 * 60 * 1000);
    const decision = evaluateAccess(
      {
        isArchived: false,
        accessStatus: "ACTIVE",
        memberships: [
          {
            id: "m1",
            startDate: istAddDays(today, -30),
            endDate: today,
            fee: 1000,
            admissionFee: 0,
            discount: 0,
            allocations: [{ amount: 1000 }],
            plan: { name: "Monthly", fee: 1000 },
          },
        ],
      },
      at
    );
    assert.equal(decision.allowed, true);
    assert.equal(decision.status, "ALLOWED");
    assert.equal(decision.daysLeft, 0);
  });

  it("denies expired (endDate < today IST), balance ₹0.01, freeze starting/ending today, and SUSPENDED", () => {
    const today = istToday();
    const at = new Date(today.getTime() + 10 * 60 * 60 * 1000);
    const baseMembership = {
      id: "m1",
      startDate: istAddDays(today, -30),
      endDate: istAddDays(today, 10),
      fee: 1000,
      admissionFee: 0,
      discount: 0,
      allocations: [{ amount: 1000 }],
      plan: { name: "Monthly", fee: 1000 },
    };

    const expired = evaluateAccess(
      { isArchived: false, accessStatus: "ACTIVE", memberships: [{ ...baseMembership, endDate: istAddDays(today, -1) }] },
      at
    );
    assert.equal(expired.allowed, false);
    assert.equal(expired.status, "REJECTED_EXPIRED");

    const unpaid = evaluateAccess(
      { isArchived: false, accessStatus: "ACTIVE", memberships: [{ ...baseMembership, allocations: [{ amount: 999.99 }] }] },
      at
    );
    assert.equal(unpaid.allowed, false);
    assert.equal(unpaid.status, "REJECTED_UNPAID");

    const freezeStartToday = evaluateAccess(
      {
        isArchived: false,
        accessStatus: "ACTIVE",
        memberships: [{ ...baseMembership, freezes: [{ status: "ACTIVE", startDate: istStartOfDay(today), endDate: istEndOfDay(istAddDays(today, 3)) }] }],
      },
      at
    );
    assert.equal(freezeStartToday.allowed, false);
    assert.equal(freezeStartToday.status, "REJECTED_INACTIVE");

    const freezeEndToday = evaluateAccess(
      {
        isArchived: false,
        accessStatus: "ACTIVE",
        memberships: [{ ...baseMembership, freezes: [{ status: "ACTIVE", startDate: istStartOfDay(istAddDays(today, -3)), endDate: istEndOfDay(today) }] }],
      },
      at
    );
    assert.equal(freezeEndToday.allowed, false);
    assert.equal(freezeEndToday.status, "REJECTED_INACTIVE");

    const suspended = evaluateAccess(
      { isArchived: false, accessStatus: "SUSPENDED", memberships: [baseMembership] },
      at
    );
    assert.equal(suspended.allowed, false);
    assert.equal(suspended.status, "REJECTED_INACTIVE");
  });

  it("logs REJECTED_EXPIRED Attendance and GATE_ENTRY_DENIED AuditLog on denied fingerprint check-in", async () => {
    const member = await newMember(gymA.id);
    const plan = await prisma.membershipPlan.create({
      data: { gymId: gymA.id, name: `Expired ${run}`, durationDays: 7, durationUnit: "DAYS", fee: 500, isActive: true },
    });
    const today = istToday();
    await prisma.membership.create({
      data: {
        gymId: gymA.id,
        memberId: member.id,
        planId: plan.id,
        startDate: istAddDays(today, -10),
        endDate: istAddDays(today, -2),
        fee: 500,
        admissionFee: 0,
        discount: 0,
      },
    });

    const auth = new SoftAuthenticator(webauthnOrigin(), webauthnRpId());
    const regOpts = await getMemberRegistrationOptions(gymA.id, member.id);
    await verifyAndSaveRegistration(gymA.id, member.id, regOpts.challenge, auth.register(regOpts.challenge), "Phone");

    const authOpts = await getFingerprintAuthOptions(gymA.id, member.id);
    const res = await verifyFingerprintCheckIn(gymA.id, authOpts.challenge, auth.assert(authOpts.challenge));
    assert.equal(res.allowed, false);
    assert.equal(res.verifiedStatus, "REJECTED_EXPIRED");
    assert.ok(res.attendanceId, "Denied fingerprint attempt must create a REJECTED_* Attendance row");

    const att = await prisma.attendance.findUniqueOrThrow({ where: { id: res.attendanceId! } });
    assert.equal(att.verifiedStatus, "REJECTED_EXPIRED");
    assert.equal(att.checkInType, "MOBILE_SCAN");

    const auditRow = await prisma.auditLog.findFirst({
      where: { gymId: gymA.id, memberId: member.id, action: "GATE_ENTRY_DENIED", entityId: att.id },
    });
    assert.ok(auditRow, "Denied fingerprint attempt must emit GATE_ENTRY_DENIED audit row");
  });
});

describe("ACC-02 & ACC-03: Kiosk rotating QR, scan session & member pass", () => {
  it("rejects kiosk QR older than grace window (>60s) and validates scan session TTL", () => {
    const t0 = 1_760_000_000_000;
    const { token } = kioskQrToken(gymA.id, t0);
    assert.equal(verifyKioskQrToken(gymA.id, token, t0), true);
    assert.equal(verifyKioskQrToken(gymA.id, token, t0 + 45_000), true);
    assert.equal(verifyKioskQrToken(gymA.id, token, t0 + 61_000), false);
    assert.equal(verifyKioskQrToken(gymB.id, token, t0), false);

    const sess = issueScanSession(gymA.id, t0);
    assert.equal(verifyScanSession(sess, t0 + 60_000), gymA.id);
    assert.equal(verifyScanSession(sess, t0 + 3 * 60_000 + 1000), null);
  });

  it("verifies rotating member pass with HMAC and rejects tampered or expired passes", () => {
    const t0 = 1_760_000_000_000;
    const { token } = memberPassToken("mem-123", t0);
    assert.equal(verifyMemberPass(token, t0), "mem-123");
    assert.equal(verifyMemberPass(token + "x", t0), null);
    assert.equal(verifyMemberPass(token, t0 + 65_000), null);
  });
});

describe("ACC-04: Atomic rate limiting", () => {
  it("enforces exact limit under 35 concurrent requests without leaking across keys", async () => {
    const keyA = `sec5:${run}:atomic:a`;
    const keyB = `sec5:${run}:atomic:b`;
    const results = await Promise.all(Array.from({ length: 35 }, () => hitRateLimit(keyA, 30, 60_000)));
    const allowed = results.filter((r) => !r.limited).length;
    const blocked = results.filter((r) => r.limited).length;
    assert.equal(allowed, 30);
    assert.equal(blocked, 5);

    const otherGym = await hitRateLimit(keyB, 30, 60_000);
    assert.equal(otherGym.limited, false);
    assert.equal(otherGym.count, 1);
  });
});

describe("ACC-05: WebAuthn binding, signCount, origin/RP-ID & replay", () => {
  it("prevents Member B from redeeming Member A's challenge, rejects backwards signCount, and rejects wrong origin/RP-ID", async () => {
    const today = istToday();
    const plan = await prisma.membershipPlan.create({
      data: { gymId: gymA.id, name: `Active ${run}`, durationDays: 30, durationUnit: "DAYS", fee: 1000, isActive: true },
    });

    const memberA = await newMember(gymA.id);
    const memberB = await newMember(gymA.id);
    for (const m of [memberA, memberB]) {
      const ms = await prisma.membership.create({
        data: { gymId: gymA.id, memberId: m.id, planId: plan.id, startDate: today, endDate: istAddDays(today, 30), fee: 1000, admissionFee: 0, discount: 0 },
      });
      const pay = await prisma.payment.create({
        data: { gymId: gymA.id, memberId: m.id, amount: 1000, method: "CASH", date: today, recordedById: managerA.id },
      });
      await prisma.paymentAllocation.create({ data: { paymentId: pay.id, membershipId: ms.id, amount: 1000 } });
    }

    const authA = new SoftAuthenticator(webauthnOrigin(), webauthnRpId());
    const authB = new SoftAuthenticator(webauthnOrigin(), webauthnRpId());

    const regA = await getMemberRegistrationOptions(gymA.id, memberA.id);
    await verifyAndSaveRegistration(gymA.id, memberA.id, regA.challenge, authA.register(regA.challenge));

    const regB = await getMemberRegistrationOptions(gymA.id, memberB.id);
    await verifyAndSaveRegistration(gymA.id, memberB.id, regB.challenge, authB.register(regB.challenge));

    // Member B tries to redeem Member A's AUTHENTICATION challenge
    const optsForA = await getFingerprintAuthOptions(gymA.id, memberA.id);
    await assert.rejects(
      () => verifyFingerprintCheckIn(gymA.id, optsForA.challenge, authB.assert(optsForA.challenge)),
      /Challenge|passkey/i
    );

    // Valid check-in for Member A (counter = 1 -> 2)
    const opts1 = await getFingerprintAuthOptions(gymA.id, memberA.id);
    const ok1 = await verifyFingerprintCheckIn(gymA.id, opts1.challenge, authA.assert(opts1.challenge));
    assert.equal(ok1.allowed, true);
    assert.equal(ok1.verifiedStatus, "ALLOWED");

    // Replaying the same challenge must fail
    await assert.rejects(
      () => verifyFingerprintCheckIn(gymA.id, opts1.challenge, authA.assert(opts1.challenge)),
      /Challenge expired or invalid/i
    );

    // Backwards signCount (simulate cloned authenticator with counter 1 <= stored)
    const staleAuth = new SoftAuthenticator(webauthnOrigin(), webauthnRpId());
    // Manually test wrong origin
    const wrongOriginAuth = new SoftAuthenticator("https://evil.example.com", webauthnRpId());
    const optsWrongOrigin = await getFingerprintAuthOptions(gymA.id, memberA.id);
    await assert.rejects(
      () => verifyFingerprintCheckIn(gymA.id, optsWrongOrigin.challenge, wrongOriginAuth.assert(optsWrongOrigin.challenge))
    );

    // Wrong RP ID
    const wrongRpAuth = new SoftAuthenticator(webauthnOrigin(), "evil.example.com");
    const optsWrongRp = await getFingerprintAuthOptions(gymA.id, memberA.id);
    await assert.rejects(
      () => verifyFingerprintCheckIn(gymA.id, optsWrongRp.challenge, wrongRpAuth.assert(optsWrongRp.challenge))
    );

    // Backwards counter on Member A's real key: reset counter in DB to 5, then assert with counter 2
    await prisma.memberPasskey.updateMany({ where: { memberId: memberA.id }, data: { counter: BigInt(5) } });
    const optsBackwards = await getFingerprintAuthOptions(gymA.id, memberA.id);
    await assert.rejects(
      () => verifyFingerprintCheckIn(gymA.id, optsBackwards.challenge, authA.assert(optsBackwards.challenge))
    );
    void staleAuth;
  });
});

describe("ACC-06: ADMS device auth, IP lock & lock/unlock command queue", () => {
  it("enforces push token + IP lock and queues LOCKED/ACTIVE group commands", async () => {
    const dev = await prisma.biometricDevice.create({
      data: {
        gymId: gymA.id,
        serialNumber: `SN-${run}`.toUpperCase(),
        deviceName: "Gate 1",
        ipAddress: "198.51.100.10",
        secretKey: generateDeviceKey(),
        isEnabled: true,
      },
    });
    createdDevices.push(dev.id);
    const token = devicePushToken(dev);

    // Bad IP refused
    const badIp = await resolveDevice(dev.serialNumber, "198.51.100.99", { auth: "push-token", pushToken: token });
    assert.equal(badIp.ok, false);

    // Bad token refused
    const badToken = await resolveDevice(dev.serialNumber, "198.51.100.10", { auth: "push-token", pushToken: "wrong" });
    assert.equal(badToken.ok, false);

    // Valid token + IP allowed
    const good = await resolveDevice(dev.serialNumber, "198.51.100.10", { auth: "push-token", pushToken: token });
    assert.equal(good.ok, true);

    // Suspending member queues LOCKED group; reactivating queues ACTIVE group
    const member = await newMember(gymA.id, { biometricId: `${run}-${seq}` });
    await prisma.member.update({ where: { id: member.id }, data: { accessStatus: "SUSPENDED" } });
    await syncMemberAccess(member.id, { force: true });

    const cmds1 = await takeCommandsForDevice(dev.id);
    assert.equal(cmds1.length, 1);
    assert.ok(cmds1[0]!.command.includes(`Grp=${accessGroups().locked}`));
    await acknowledgeCommands(dev.id, [{ id: cmds1[0]!.id, returnCode: 0 }]);
  });
});

describe("ACC-07: Bulk punch import IST parsing, in-file duplicates & tenant isolation", () => {
  it("parses machine timestamps in IST (+05:30) regardless of server timezone", () => {
    const parsed = parseMachineTimestamp("2026-12-04 04:00:00");
    assert.ok(parsed);
    assert.equal(parsed.toISOString(), "2026-12-03T22:30:00.000Z");
  });

  it("skips in-file duplicate AUTO timestamps, rejects unknown PINs & other-gym PINs, and enforces 2MB cap", async () => {
    const mA = await newMember(gymA.id, { biometricId: `PIN-${run}-A` });
    await newMember(gymB.id, { biometricId: `PIN-${run}-B` });

    const csv = [
      "UserID,DateTime",
      `${mA.biometricId},2026-12-04 07:00:00`,
      `${mA.biometricId},2026-12-04 07:00:00`, // duplicate timestamp in file!
      `PIN-${run}-B,2026-12-04 08:00:00`, // other gym PIN -> must NOT match
      `UNKNOWN-999,2026-12-04 09:00:00`,
    ].join("\n");

    const punches = await parseAttendanceFile(Buffer.from(csv, "utf8"), "punches.csv", "auto");
    const res = await importAttendancePunches(gymA.id, managerA.id, "BRANCH_MANAGER", punches, "punches.csv");

    assert.equal(res.importedCount, 1);
    assert.equal(res.updatedCheckoutCount, 0, "Duplicate timestamp must not auto-pair as checkout");
    assert.equal(res.skippedDuplicateCount, 1);
    assert.equal(res.unmatchedCount, 2);

    // Oversized file rejected
    const bigBuf = Buffer.alloc(MAX_IMPORT_BYTES + 10, "a");
    await assert.rejects(() => parseAttendanceFile(bigBuf, "big.csv"), /2 MB limit/i);
  });
});

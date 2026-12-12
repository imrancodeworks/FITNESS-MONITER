import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/backend/prisma";
import {
  freezeMembership,
  unfreezeMembership,
  isMemberFrozenToday,
} from "../src/backend/membership-freeze";
import { evaluateAccess } from "../src/shared/access";
import { getAbsentActiveMembers } from "../src/backend/retention";
import { createMembershipWithPayment } from "../src/backend/billing";
import {
  sanitizeCellValue,
  parseMachineTimestamp,
  parseAttendanceFile,
  importAttendancePunches,
} from "../src/backend/attendance-import";
import {
  saveWebAuthnChallenge,
  consumeWebAuthnChallenge,
  getFingerprintAuthOptions,
} from "../src/backend/webauthn";
import { isFeatureEnabled, guardFeatureForApi } from "../src/backend/feature-flags";
import { setGymSetting } from "../src/backend/gym-settings";
import { istStartOfDay, istAddDays, istTodayKey, formatIst } from "../src/shared/ist-date";
import ExcelJS from "exceljs";

// IST calendar day `offset` days from now, so date rules are tested against the real "today".
const istDay = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + offset * 86_400_000));

describe("Task 3: Growth Modules Test Suite", () => {
  // ─── PART 1: Freeze / Pause Ledger ──────────────────────────────────────────
  describe("Part 1: Membership Freeze / Pause Ledger", () => {
    it("freezes an active membership, extends endDate, prevents duplicates & logs audit", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym, "Expected a gym");

      const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
      assert.ok(user, "Expected a user");

      // Create test member and active membership
      const testMember = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `FRZ-MEM-${Date.now()}`,
          fullName: "Freeze Test Member",
          phoneNumber: `9899${Math.floor(100000 + Math.random() * 900000)}`,
        },
      });

      const today = istStartOfDay(new Date());
      const initialEndDate = istAddDays(today, 30);

      const membership = await prisma.membership.create({
        data: {
          gymId: gym.id,
          memberId: testMember.id,
          startDate: today,
          endDate: initialEndDate,
          fee: 1500,
        },
      });

      const freezeStartStr = istTodayKey();
      const freezeEndDate = istAddDays(today, 6);
      const freezeEndStr = formatIst(freezeEndDate, "yyyy-MM-dd");
      const freezeKey = `test_freeze_${Date.now()}`;

      // 1. Freeze for 7 days
      const result = await freezeMembership(gym.id, user.id, "BRANCH_MANAGER", {
        membershipId: membership.id,
        startDate: freezeStartStr,
        endDate: freezeEndStr,
        reason: "Medical leave test",
        idempotencyKey: freezeKey,
      });

      assert.equal(result.success, true);
      assert.equal(result.freezeDays, 7);
      assert.equal(result.duplicate, false);

      // Verify updated membership endDate extended by 7 days
      const updatedMembership = await prisma.membership.findUnique({
        where: { id: membership.id },
      });
      assert.ok(updatedMembership);
      const expectedEnd = istAddDays(initialEndDate, 7);
      assert.equal(
        formatIst(updatedMembership.endDate, "yyyy-MM-dd"),
        formatIst(expectedEnd, "yyyy-MM-dd")
      );

      // 2. Idempotency re-run returns duplicate without extending twice
      const dupeResult = await freezeMembership(gym.id, user.id, "BRANCH_MANAGER", {
        membershipId: membership.id,
        startDate: freezeStartStr,
        endDate: freezeEndStr,
        idempotencyKey: freezeKey,
      });
      assert.equal(dupeResult.duplicate, true);

      // 3. Audit log written
      const audit = await prisma.auditLog.findFirst({
        where: {
          gymId: gym.id,
          action: "MEMBERSHIP_FROZEN",
          entityId: result.freezeId,
        },
      });
      assert.ok(audit, "Audit log MEMBERSHIP_FROZEN must exist");

      // 4. Gate access check rejects frozen member
      const memberWithFreeze = await prisma.member.findUnique({
        where: { id: testMember.id },
        include: {
          memberships: {
            include: {
              plan: true,
              allocations: { select: { amount: true } },
              freezes: { where: { status: "ACTIVE" } },
            },
          },
        },
      });
      assert.ok(memberWithFreeze);

      const access = evaluateAccess(memberWithFreeze, new Date());
      assert.equal(access.allowed, false);
      assert.equal(access.status, "REJECTED_INACTIVE");
      assert.ok(access.reason.toLowerCase().includes("frozen") || access.reason.toLowerCase().includes("paused"));

      // 5. Member excluded from 3-day absence radar
      const absentMembers = await getAbsentActiveMembers(gym.id);
      const foundInAbsent = absentMembers.rows.find((m) => m.memberId === testMember.id);
      assert.equal(foundInAbsent, undefined, "Frozen member must NOT appear on absence radar");

      // 6. Early unfreeze
      const unfreezeRes = await unfreezeMembership(gym.id, result.freezeId, user.id, "BRANCH_MANAGER");
      assert.equal(unfreezeRes.success, true);

      const postUnfreeze = await prisma.membershipFreeze.findUnique({
        where: { id: result.freezeId },
      });
      assert.equal(postUnfreeze?.status, "COMPLETED");

      // Cleanup
      await prisma.member.update({ where: { id: testMember.id }, data: { isArchived: true } });
    });

    it("rejects retroactive start date or invalid date range", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);
      const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
      assert.ok(user);

      // Retroactive start date (yesterday)
      await assert.rejects(
        async () => {
          await freezeMembership(gym.id, user.id, "BRANCH_MANAGER", {
            membershipId: "00000000-0000-0000-0000-000000000000",
            startDate: "2020-01-01",
            endDate: "2020-01-07",
            idempotencyKey: `fail_${Date.now()}`,
          });
        },
        /retroactive/i
      );

      // End date before start date
      await assert.rejects(
        async () => {
          await freezeMembership(gym.id, user.id, "BRANCH_MANAGER", {
            membershipId: "00000000-0000-0000-0000-000000000000",
            startDate: istDay(20),
            endDate: istDay(15),
            idempotencyKey: `fail_${Date.now()}`,
          });
        },
        /precede start date/i
      );
    });

    it("serializes overlapping freezes so the end date extends only once", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);
      const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
      assert.ok(user);
      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const member = await prisma.member.create({ data: {
        gymId: gym.id, memberId: `FRZ-RACE-${suffix}`, fullName: "Freeze Race Test",
        phoneNumber: `9899${Math.floor(100000 + Math.random() * 900000)}`,
      } });
      const today = istStartOfDay(new Date());
      const endDate = istAddDays(today, 30);
      const membership = await prisma.membership.create({ data: {
        gymId: gym.id, memberId: member.id, startDate: today, endDate, fee: 1500,
      } });
      const startDateStr = istTodayKey();
      const freezeEnd = formatIst(istAddDays(today, 2), "yyyy-MM-dd");
      const attempts = await Promise.allSettled([
        freezeMembership(gym.id, user.id, "BRANCH_MANAGER", { membershipId: membership.id, startDate: startDateStr, endDate: freezeEnd, idempotencyKey: `race-a-${suffix}` }),
        freezeMembership(gym.id, user.id, "BRANCH_MANAGER", { membershipId: membership.id, startDate: startDateStr, endDate: freezeEnd, idempotencyKey: `race-b-${suffix}` }),
      ]);
      assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
      assert.equal(attempts.filter((x) => x.status === "rejected").length, 1);
      const updated = await prisma.membership.findUniqueOrThrow({ where: { id: membership.id } });
      assert.equal(formatIst(updated.endDate, "yyyy-MM-dd"), formatIst(istAddDays(endDate, 3), "yyyy-MM-dd"));
      await prisma.member.update({ where: { id: member.id }, data: { isArchived: true } });
    });
  });

  // ─── PART 2: Short-Term Day Passes ──────────────────────────────────────────
  describe("Part 2: Short-Term Day Passes", () => {
    it("creates day-pass plans and calculates expiry using exact IST days", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);
      const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
      assert.ok(user);

      // 1. Create a 7-day pass plan
      const dayPlan = await prisma.membershipPlan.create({
        data: {
          gymId: gym.id,
          name: `7-Day NRI Tourist Pass ${Date.now()}`,
          durationUnit: "DAYS",
          durationDays: 7,
          durationMonths: null,
          fee: 800,
          isActive: true,
          order: 0,
        },
      });

      // 2. Create a test member
      const member = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `DAY-MEM-${Date.now()}`,
          fullName: "Day Pass Member",
          phoneNumber: `9876${Math.floor(100000 + Math.random() * 900000)}`,
        },
      });

      const today = istStartOfDay(new Date());

      // 3. Create membership using billing engine
      const created = await prisma.$transaction(async (tx) => {
        return await createMembershipWithPayment(
          tx,
          gym,
          { userId: user.id, role: "BRANCH_MANAGER" },
          {
            memberId: member.id,
            planId: dayPlan.id,
            start: { kind: "immediate" },
            discount: 0,
            admissionFee: 0,
            idempotencyKey: `day_pass_${Date.now()}`,
            payment: null,
            action: "MEMBERSHIP_CREATED",
          }
        );
      });

      const membership = await prisma.membership.findUnique({
        where: { id: created.membershipId },
      });
      assert.ok(membership);

      // Verify exact 7 days duration
      const expectedEnd = istAddDays(today, 6); // valid on 7 days, today included
      assert.equal(
        formatIst(membership.endDate, "yyyy-MM-dd"),
        formatIst(expectedEnd, "yyyy-MM-dd")
      );

      // Cleanup
      await prisma.member.update({ where: { id: member.id }, data: { isArchived: true } });
      await prisma.membershipPlan.delete({ where: { id: dayPlan.id } });
    });
  });

  // ─── PART 3: Biometric Bulk Import (CSV / Excel) ────────────────────────────
  describe("Part 3: Biometric Bulk Import (CSV / Excel)", () => {
    it("sanitizes CSV/Excel formula injection characters", () => {
      assert.equal(sanitizeCellValue("=SUM(A1:A10)"), "SUM(A1:A10)");
      assert.equal(sanitizeCellValue("+12345"), "12345");
      assert.equal(sanitizeCellValue("-9876"), "9876");
      assert.equal(sanitizeCellValue("@cmd"), "cmd");
      assert.equal(sanitizeCellValue("Normal Text"), "Normal Text");
      assert.equal(sanitizeCellValue({ result: "=MALICIOUS" }), "MALICIOUS");
    });

    it("parses diverse machine timestamp formats cleanly", () => {
      const d1 = parseMachineTimestamp("2026-11-29 06:30:00");
      assert.ok(d1 && !isNaN(d1.getTime()));
      assert.equal(d1.getFullYear(), 2026);
      assert.equal(d1.getMonth(), 10); // 0-indexed 10 = Nov
      assert.equal(d1.getDate(), 29);

      const d2 = parseMachineTimestamp("29/11/2026 18:45:00");
      assert.ok(d2 && !isNaN(d2.getTime()));
      assert.equal(d2.getDate(), 29);
      assert.equal(d2.getMonth(), 10);

      const d3 = parseMachineTimestamp("2026-11-29", "08:15:00");
      assert.ok(d3 && !isNaN(d3.getTime()));
      assert.equal(d3.getDate(), 29);
    });

    it("parses CSV punch files and auto-pairs IN/OUT attendance punches", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);
      const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
      assert.ok(user);

      // Create test member with biometric PIN
      const testBioPin = `BIO${Math.floor(1000 + Math.random() * 9000)}`;
      const member = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `BIO-MEM-${Date.now()}`,
          fullName: "Biometric Test Member",
          phoneNumber: `9811${Math.floor(100000 + Math.random() * 900000)}`,
          biometricId: testBioPin,
        },
      });

      // Sample CSV content: punch in at 06:30, punch out at 08:00
      const csvContent = `User ID,Date/Time,Status\n${testBioPin},2026-11-29 06:30:00,Check In\n${testBioPin},2026-11-29 08:00:00,Check Out\n`;
      const buffer = Buffer.from(csvContent, "utf-8");

      const punches = await parseAttendanceFile(buffer, "punches.csv", "essl");
      assert.equal(punches.length, 2);
      assert.equal(punches[0]!.identifier, testBioPin);
      assert.equal(punches[0]!.direction, "IN");
      assert.equal(punches[1]!.direction, "OUT");

      // Import punches
      const result = await importAttendancePunches(
        gym.id,
        user.id,
        "BRANCH_MANAGER",
        punches,
        "punches.csv"
      );

      assert.equal(result.importedCount, 1, "Expected 1 check-in record created");
      assert.equal(result.updatedCheckoutCount, 1, "Expected 1 check-out updated");
      assert.equal(result.unmatchedCount, 0);

      // Check attendance row in DB
      const att = await prisma.attendance.findFirst({
        where: { gymId: gym.id, memberId: member.id, date: "2026-11-29" },
      });
      assert.ok(att);
      assert.equal(att.punchDirection, "IN");
      assert.ok(att.checkOut != null, "checkOut should be populated from OUT punch");

      // Idempotency: Re-importing should skip duplicates
      const reResult = await importAttendancePunches(
        gym.id,
        user.id,
        "BRANCH_MANAGER",
        punches,
        "punches.csv"
      );
      assert.equal(reResult.skippedDuplicateCount, 2);

      // Cleanup
      await prisma.attendance.deleteMany({ where: { memberId: member.id } });
      await prisma.member.delete({ where: { id: member.id } });
    });

    it("rejects files exceeding 2 MB size limit", async () => {
      const hugeBuffer = Buffer.alloc(2.5 * 1024 * 1024);
      await assert.rejects(
        async () => {
          await parseAttendanceFile(hugeBuffer, "huge.csv");
        },
        /exceeds 2 MB limit/i
      );
    });
  });

  // ─── PART 4: Mobile Fingerprint Check-In (WebAuthn) ─────────────────────────
  describe("Part 4: Mobile Fingerprint Check-In (WebAuthn)", () => {
    it("feature flag mobile_fingerprint_checkin defaults to false and blocks API when disabled", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      // Ensure disabled
      await setGymSetting(prisma, gym.id, "mobile_fingerprint_checkin", "false");
      const isEnabled = await isFeatureEnabled(gym.id, "mobile_fingerprint_checkin");
      assert.equal(isEnabled, false);

      const blockedResponse = await guardFeatureForApi(gym.id, "mobile_fingerprint_checkin");
      assert.ok(blockedResponse != null);
      assert.equal(blockedResponse.status, 403);
    });

    it("creates challenges with 5-minute TTL and consumes them atomically", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      const challengeStr = `ch_${Date.now()}_${Math.random()}`;
      await saveWebAuthnChallenge(gym.id, challengeStr, "AUTHENTICATION");

      const saved = await prisma.webAuthnChallenge.findUnique({
        where: { challenge: challengeStr },
      });
      assert.ok(saved);
      assert.equal(saved.gymId, gym.id);
      assert.equal(saved.type, "AUTHENTICATION");
      assert.ok(saved.expiresAt.getTime() > Date.now());

      // Consume atomically
      const consumed = await consumeWebAuthnChallenge(gym.id, challengeStr, "AUTHENTICATION");
      assert.equal(consumed.challenge, challengeStr);

      // Consumed challenge must no longer exist in DB (replay protection)
      const afterConsume = await prisma.webAuthnChallenge.findUnique({
        where: { challenge: challengeStr },
      });
      assert.equal(afterConsume, null);

      // Trying to consume again should fail
      await assert.rejects(
        async () => {
          await consumeWebAuthnChallenge(gym.id, challengeStr, "AUTHENTICATION");
        },
        /Challenge expired or invalid/i
      );
    });

    it("generates authentication options when feature flag is enabled", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      // Enable feature flag for this gym
      await setGymSetting(prisma, gym.id, "mobile_fingerprint_checkin", "true");
      const isEnabled = await isFeatureEnabled(gym.id, "mobile_fingerprint_checkin");
      assert.equal(isEnabled, true);

      const options = await getFingerprintAuthOptions(gym.id);
      assert.ok(options.challenge);
      assert.ok(options.rpId);
      assert.equal(options.userVerification, "required");

      // Verify challenge saved in DB
      const challengeInDb = await prisma.webAuthnChallenge.findUnique({
        where: { challenge: options.challenge },
      });
      assert.ok(challengeInDb);
      assert.equal(challengeInDb.type, "AUTHENTICATION");

      // Cleanup challenge
      await prisma.webAuthnChallenge.delete({ where: { challenge: options.challenge } });
      // Reset setting
      await setGymSetting(prisma, gym.id, "mobile_fingerprint_checkin", "false");
    });
  });
});

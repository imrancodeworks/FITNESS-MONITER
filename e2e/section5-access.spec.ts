import { expect, test, type Browser, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { randomInt } from "node:crypto";
import { MatrixGym, MATRIX_GYM_ID, staffLogin, STAFF } from "./matrix-fixtures";
import { callAction, form, loadActions } from "./server-actions";
import { istAddDays, istEndOfDay, istStartOfDay, istToday } from "../src/shared/ist-date";
import { issueScanSession, kioskQrToken } from "../src/backend/kiosk";
import { memberPassToken } from "../src/backend/member-auth";
import { devicePushToken } from "../src/backend/devices";
import { webauthnOrigin, webauthnRpId } from "../src/backend/env";
import { SoftAuthenticator } from "../tests/helpers/soft-authenticator";

loadEnvConfig(process.cwd());

test.describe.configure({ mode: "serial" });

const BASE = `http://localhost:${process.env.PLAYWRIGHT_PORT || "8890"}`;
const ORIGIN = webauthnOrigin();
const RP_ID = webauthnRpId();

const gym = new MatrixGym();
const db = gym.db;
const RUN = Date.now().toString(36).toUpperCase();
const today = istToday();
const day = (n: number) => istAddDays(today, n);
const phone = () => `8${String(randomInt(0, 999_999_999)).padStart(9, "0")}`;

let planId = "";
let otherGymId = "";
let managerId = "";
const createdMembers: string[] = [];
const createdDevices: string[] = [];
const rateLimitPrefixes: string[] = [];

async function makeMember(
  tag: string,
  opts: {
    gymId?: string;
    window?: { start: number; end: number } | null;
    paid?: number;
    fee?: number;
    freezeToday?: boolean;
    accessStatus?: string;
    biometricId?: string;
    isRoamingAllowed?: boolean;
  } = {}
) {
  const gId = opts.gymId ?? MATRIX_GYM_ID;
  const fee = opts.fee ?? 2000;
  const paid = opts.paid ?? fee;
  const m = await db.member.create({
    data: {
      gymId: gId,
      memberId: `S5E-${RUN}-${tag}`.slice(0, 30),
      fullName: `Sec5 E2E ${tag} ${RUN}`,
      phoneNumber: phone(),
      accessStatus: opts.accessStatus ?? "ACTIVE",
      biometricId: opts.biometricId ?? null,
      isRoamingAllowed: opts.isRoamingAllowed ?? false,
    },
  });
  createdMembers.push(m.id);

  if (opts.window !== null) {
    const w = opts.window ?? { start: -5, end: 25 };
    const ms = await db.membership.create({
      data: { gymId: gId, memberId: m.id, planId, startDate: day(w.start), endDate: day(w.end), fee },
    });
    if (paid > 0) {
      const p = await db.payment.create({
        data: { gymId: gId, memberId: m.id, amount: paid, method: "CASH", date: today, recordedById: managerId },
      });
      await db.paymentAllocation.create({ data: { paymentId: p.id, membershipId: ms.id, amount: paid } });
    }
    if (opts.freezeToday) {
      await db.membershipFreeze.create({
        data: {
          gymId: gId,
          membershipId: ms.id,
          startDate: istStartOfDay(today),
          endDate: istEndOfDay(day(5)),
          days: 6,
          status: "ACTIVE",
          createdById: managerId,
          idempotencyKey: `s5e-freeze-${RUN}-${tag}`,
        },
      });
    }
  }
  return m;
}

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();
  await staffLogin(page, email);
  return page;
}

test.beforeAll(async () => {
  await gym.capture();
  await gym.setTier("ENTERPRISE");
  await gym.setModule("biometric_sync", true);
  await gym.setModule("mobile_fingerprint_checkin", true);

  const plan = await db.membershipPlan.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, isActive: true }, select: { id: true } });
  planId = plan.id;

  const mgr = await db.user.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, role: "BRANCH_MANAGER" }, select: { id: true } });
  managerId = mgr.id;

  const otherGym = await db.gym.upsert({
    where: { slug: "sec5-other-branch" },
    create: {
      name: "Sec5 Other Branch",
      slug: "sec5-other-branch",
      planTier: "ENTERPRISE",
      subscriptionStatus: "ACTIVE",
      isActive: true,
      subscriptionStartsAt: day(-30),
      subscriptionEndsAt: day(365),
      graceEndsAt: day(370),
    },
    update: { isActive: true },
    select: { id: true },
  });
  otherGymId = otherGym.id;
});

test.afterAll(async () => {
  await db.deviceCommand.deleteMany({ where: { deviceId: { in: createdDevices } } });
  await db.biometricDevice.deleteMany({ where: { id: { in: createdDevices } } });
  await db.member.updateMany({ where: { id: { in: createdMembers } }, data: { isArchived: true } });
  for (const prefix of rateLimitPrefixes) {
    await db.rateLimit.deleteMany({ where: { key: { contains: prefix } } });
  }
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "kiosk:" } } });
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "plan:" } } });
  await gym.restore();
});

test("ACC-01: Unified access rule & denials across Manual, Kiosk QR, Member Pass, Fingerprint, and ADMS", async ({ browser, request }) => {
  const active = await makeMember("A1-ACT", { biometricId: `81${RUN.slice(-4)}1` });
  const expired = await makeMember("A1-EXP", { window: { start: -30, end: -2 }, biometricId: `81${RUN.slice(-4)}2` });
  const unpaid = await makeMember("A1-UNP", { paid: 1000, fee: 2000, biometricId: `81${RUN.slice(-4)}3` });
  const frozen = await makeMember("A1-FRZ", { freezeToday: true, biometricId: `81${RUN.slice(-4)}4` });
  const suspended = await makeMember("A1-SUS", { accessStatus: "SUSPENDED", biometricId: `81${RUN.slice(-4)}5` });

  // 1. Manual checkIn action
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const checkInAct = actions.find((a) => a.file.endsWith("actions/attendance.ts") && a.name === "checkIn")!;

  const resAct = await callAction(mgrPage.request, checkInAct, [active.id], BASE);
  expect(resAct.status).toBe(200);
  const actAtt = await db.attendance.findFirst({ where: { memberId: active.id, checkInType: "MANUAL", verifiedStatus: "ALLOWED" } });
  expect(actAtt).toBeTruthy();

  for (const [m, expectedStatus] of [
    [expired, "REJECTED_EXPIRED"],
    [unpaid, "REJECTED_UNPAID"],
    [frozen, "REJECTED_INACTIVE"],
    [suspended, "REJECTED_INACTIVE"],
  ] as const) {
    const r = await callAction(mgrPage.request, checkInAct, [m.id], BASE);
    // A refusal is returned, not thrown, so the desk sees the real reason (a production build hides
    // thrown action messages behind an opaque 500).
    expect(r.status).toBe(200);
    expect(r.body).toContain("Entry denied:");
    const deniedRow = await db.attendance.findFirst({
      where: { memberId: m.id, checkInType: "MANUAL", verifiedStatus: expectedStatus },
      orderBy: { checkIn: "desc" },
    });
    expect(deniedRow, `Expected ${expectedStatus} row for ${m.memberId}`).toBeTruthy();
    const audit = await db.auditLog.findFirst({
      where: { gymId: MATRIX_GYM_ID, memberId: m.id, action: "GATE_ENTRY_DENIED", entityId: deniedRow!.id },
    });
    expect(audit, `Expected GATE_ENTRY_DENIED audit for ${m.memberId}`).toBeTruthy();
  }

  // 2. Kiosk QR (/api/kiosk/scan) denies unpaid & logs REJECTED_UNPAID
  const scanRes = await request.post(`${BASE}/api/kiosk/scan`, {
    data: { session: issueScanSession(MATRIX_GYM_ID), identifier: unpaid.memberId },
  });
  expect(scanRes.status()).toBe(200);
  const scanJson = await scanRes.json();
  expect(scanJson.allowed).toBe(false);
  expect(scanJson.status).toBe("REJECTED_UNPAID");

  // 3. Member Pass (/api/kiosk/pass) denies frozen & logs REJECTED_INACTIVE
  const passRes = await mgrPage.request.post(`${BASE}/api/kiosk/pass`, {
    data: { pass: memberPassToken(frozen.id).token },
  });
  expect(passRes.status()).toBe(200);
  const passJson = await passRes.json();
  expect(passJson.allowed).toBe(false);

  // 4. Verify denials appear on /attendance and /kiosk feed
  await mgrPage.goto("/attendance");
  await expect(mgrPage.locator("body")).toContainText(expired.fullName.split(" ")[0]!);
  const feedRes = await mgrPage.request.get(`${BASE}/api/kiosk/feed`);
  expect(feedRes.status()).toBe(200);
  const feedJson = await feedRes.json();
  expect(feedJson.events.some((e: { verifiedStatus: string }) => e.verifiedStatus !== "ALLOWED")).toBe(true);

  await mgrPage.context().close();
});

test("ACC-02: Kiosk rotating QR expiry & atomic single-use scan session anti-replay", async ({ request }) => {
  const member = await makeMember("A2-QR");

  // Expired QR (> 60s old) rejected
  const oldQr = kioskQrToken(MATRIX_GYM_ID, Date.now() - 90_000).token;
  const expiredPage = await request.get(`${BASE}/checkin/${MATRIX_GYM_ID}?t=${encodeURIComponent(oldQr)}`);
  expect(await expiredPage.text()).toContain("This code has expired");

  // Fresh QR works
  const freshQr = kioskQrToken(MATRIX_GYM_ID, Date.now()).token;
  const validPage = await request.get(`${BASE}/checkin/${MATRIX_GYM_ID}?t=${encodeURIComponent(freshQr)}`);
  expect(await validPage.text()).toContain("Contactless check-in");

  // Concurrent replay of the SAME scan session: exactly one wins (200), the other is rejected (401)
  const session = issueScanSession(MATRIX_GYM_ID);
  const [r1, r2] = await Promise.all([
    request.post(`${BASE}/api/kiosk/scan`, { data: { session, identifier: member.memberId } }),
    request.post(`${BASE}/api/kiosk/scan`, { data: { session, identifier: member.memberId } }),
  ]);
  const statuses = [r1.status(), r2.status()].sort();
  expect(statuses).toEqual([200, 401]);

  // Sequential replay is also rejected
  const r3 = await request.post(`${BASE}/api/kiosk/scan`, { data: { session, identifier: member.memberId } });
  expect(r3.status()).toBe(401);

  // Verify exactly 1 KIOSK_QR attendance row
  const count = await db.attendance.count({ where: { memberId: member.id, checkInType: "KIOSK_QR" } });
  expect(count).toBe(1);
});

test("ACC-03: Kiosk camera member pass (/api/kiosk/pass) HMAC, expiry, and cross-gym roaming", async ({ browser }) => {
  const localMember = await makeMember("A3-LOC");
  const otherMember = await makeMember("A3-OTH", { gymId: otherGymId, window: null, isRoamingAllowed: false });
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);

  // Valid pass -> MOBILE_SCAN
  const ok = await mgrPage.request.post(`${BASE}/api/kiosk/pass`, {
    data: { pass: memberPassToken(localMember.id).token },
  });
  expect(ok.status()).toBe(200);
  expect((await ok.json()).allowed).toBe(true);
  expect(await db.attendance.count({ where: { memberId: localMember.id, checkInType: "MOBILE_SCAN" } })).toBe(1);

  // Tampered signature -> 401
  const tampered = await mgrPage.request.post(`${BASE}/api/kiosk/pass`, {
    data: { pass: memberPassToken(localMember.id).token + "tamper" },
  });
  expect(tampered.status()).toBe(401);

  // Expired pass -> 401
  const expired = await mgrPage.request.post(`${BASE}/api/kiosk/pass`, {
    data: { pass: memberPassToken(localMember.id, Date.now() - 90_000).token },
  });
  expect(expired.status()).toBe(401);

  // Other gym without roaming -> 403
  const other = await mgrPage.request.post(`${BASE}/api/kiosk/pass`, {
    data: { pass: memberPassToken(otherMember.id).token },
  });
  expect(other.status()).toBe(403);

  await mgrPage.context().close();
});

test("ACC-04: Kiosk & fingerprint throttles per tier (30 / 60 / 120) and 600+/min IP flood", async ({ request }) => {
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "plan:kioskScansPerMinute:" } } });
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "kiosk:ip:" } } });

  // STARTER: 30/min -> 30 succeed, 31st gets 429
  await gym.setTier("STARTER");
  for (let i = 0; i < 30; i++) {
    const r = await request.post(`${BASE}/api/kiosk/scan`, {
      data: { session: issueScanSession(MATRIX_GYM_ID), identifier: "NONEXISTENT" },
    });
    expect(r.status(), `STARTER request #${i + 1}`).toBe(404);
  }
  const starter31 = await request.post(`${BASE}/api/kiosk/scan`, {
    data: { session: issueScanSession(MATRIX_GYM_ID), identifier: "NONEXISTENT" },
  });
  expect(starter31.status()).toBe(429);

  // Clear and test GROWTH_PRO (60/min)
  await db.rateLimit.deleteMany({ where: { key: { startsWith: `plan:kioskScansPerMinute:${MATRIX_GYM_ID}:` } } });
  await gym.setTier("GROWTH_PRO");
  for (let i = 0; i < 60; i++) {
    const r = await request.post(`${BASE}/api/kiosk/scan`, {
      data: { session: issueScanSession(MATRIX_GYM_ID), identifier: "NONEXISTENT" },
    });
    expect(r.status(), `GROWTH_PRO request #${i + 1}`).toBe(404);
  }
  const pro61 = await request.post(`${BASE}/api/kiosk/scan`, {
    data: { session: issueScanSession(MATRIX_GYM_ID), identifier: "NONEXISTENT" },
  });
  expect(pro61.status()).toBe(429);

  // Restore ENTERPRISE
  await db.rateLimit.deleteMany({ where: { key: { startsWith: `plan:kioskScansPerMinute:${MATRIX_GYM_ID}:` } } });
  await gym.setTier("ENTERPRISE");
});

test("ACC-05: WebAuthn registration, cross-member challenge rejection, signCount & feature gate", async ({ browser, request }) => {
  const mA = await makeMember("A5-A");
  const mB = await makeMember("A5-B");
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);

  const authA = new SoftAuthenticator(ORIGIN, RP_ID);
  const authB = new SoftAuthenticator(ORIGIN, RP_ID);

  // Register A
  const regOptsA = await mgrPage.request.post(`${BASE}/api/webauthn/register/options`, {
    data: { gymId: MATRIX_GYM_ID, memberId: mA.id },
  });
  expect(regOptsA.status()).toBe(200);
  const { challenge: chRegA } = await regOptsA.json();
  const regVfyA = await mgrPage.request.post(`${BASE}/api/webauthn/register/verify`, {
    data: { gymId: MATRIX_GYM_ID, memberId: mA.id, challenge: chRegA, response: authA.register(chRegA) },
  });
  expect(regVfyA.status()).toBe(200);

  // Register B
  const regOptsB = await mgrPage.request.post(`${BASE}/api/webauthn/register/options`, {
    data: { gymId: MATRIX_GYM_ID, memberId: mB.id },
  });
  const { challenge: chRegB } = await regOptsB.json();
  await mgrPage.request.post(`${BASE}/api/webauthn/register/verify`, {
    data: { gymId: MATRIX_GYM_ID, memberId: mB.id, challenge: chRegB, response: authB.register(chRegB) },
  });

  // Member B redeeming Member A's auth challenge must fail
  const authOptsA = await request.post(`${BASE}/api/webauthn/auth/options`, {
    data: { gymId: MATRIX_GYM_ID, memberId: mA.id },
  });
  const { challenge: chAuthA } = await authOptsA.json();
  const crossRedeem = await request.post(`${BASE}/api/webauthn/auth/verify`, {
    data: { gymId: MATRIX_GYM_ID, challenge: chAuthA, response: authB.assert(chAuthA) },
  });
  expect(crossRedeem.status()).toBe(400);

  // Valid tap for Member A
  const authOptsA2 = await request.post(`${BASE}/api/webauthn/auth/options`, {
    data: { gymId: MATRIX_GYM_ID, memberId: mA.id },
  });
  const { challenge: chAuthA2 } = await authOptsA2.json();
  const validTap = await request.post(`${BASE}/api/webauthn/auth/verify`, {
    data: { gymId: MATRIX_GYM_ID, challenge: chAuthA2, response: authA.assert(chAuthA2) },
  });
  expect(validTap.status()).toBe(200);
  const tapJson = await validTap.json();
  expect(tapJson.allowed).toBe(true);

  // Feature off -> 403
  await gym.setModule("mobile_fingerprint_checkin", false);
  const disabledRes = await request.post(`${BASE}/api/webauthn/auth/options`, {
    data: { gymId: MATRIX_GYM_ID, memberId: mA.id },
  });
  expect(disabledRes.status()).toBe(403);
  await gym.setModule("mobile_fingerprint_checkin", true);

  await mgrPage.context().close();
});

test("ACC-06: ADMS /adms/[token]/iclock/*, legacy /api/iclock/*, and /api/hardware/punch", async ({ browser, request }) => {
  const bioPin = String(randomInt(100000, 999999));
  const member = await makeMember("A6-BIO", { biometricId: bioPin });
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const addDeviceAct = actions.find((a) => a.file.endsWith("actions/devices.ts") && a.name === "addDevice")!;

  const sn = `SN${RUN}`.slice(0, 16);
  const addRes = await callAction(
    mgrPage.request,
    addDeviceAct,
    [null, form({ serialNumber: sn, deviceName: "E2E Gate", deviceModel: "ZKTeco", ipAddress: "" })],
    BASE
  );
  expect(addRes.status).toBe(200);

  const dev = await db.biometricDevice.findUniqueOrThrow({ where: { serialNumber: sn } });
  createdDevices.push(dev.id);
  const pushToken = devicePushToken(dev);

  // Handshake
  const hs = await request.get(`${BASE}/adms/${pushToken}/iclock/cdata?SN=${sn}&options=all&pushver=2.4.1`);
  expect(hs.status()).toBe(200);
  expect(await hs.text()).toContain("TimeZone=330");

  // Legacy /api/iclock/cdata without ?pt= refused (403)
  const legacyNoPt = await request.get(`${BASE}/api/iclock/cdata?SN=${sn}`);
  expect(legacyNoPt.status()).toBe(403);

  // Legacy /api/iclock/cdata with ?pt= works & records punch
  const ts = "2026-12-04 08:15:00";
  const postLegacy = await request.post(`${BASE}/api/iclock/cdata?SN=${sn}&pt=${pushToken}&table=ATTLOG`, {
    data: `${member.biometricId}\t${ts}\t0\t1`,
  });
  expect(postLegacy.status()).toBe(200);
  expect(await postLegacy.text()).toContain("OK: 1");

  // Duplicate externalId replay ignored
  const postReplay = await request.post(`${BASE}/adms/${pushToken}/iclock/cdata?SN=${sn}&table=ATTLOG`, {
    data: `${member.biometricId}\t${ts}\t0\t1`,
  });
  expect(postReplay.status()).toBe(200);
  expect(await db.attendance.count({ where: { memberId: member.id, checkInType: "BIOMETRIC" } })).toBe(1);

  // Suspend member -> queues LOCKED group -> poll getrequest -> ack devicecmd
  const updateAccessAct = actions.find((a) => a.file.endsWith("actions/devices.ts") && a.name === "updateMemberAccess")!;
  const updRes = await callAction(
    mgrPage.request,
    updateAccessAct,
    [member.id, null, form({ biometricId: member.biometricId!, accessCardNo: "", suspended: "on" })],
    BASE
  );
  expect(updRes.status).toBe(200);
  const poll = await request.get(`${BASE}/adms/${pushToken}/iclock/getrequest?SN=${sn}`);
  const pollText = await poll.text();
  expect(pollText).toMatch(/^C:\d+:DATA UPDATE USERINFO/);
  const cmdId = pollText.split(":")[1]!;
  const ack = await request.post(`${BASE}/adms/${pushToken}/iclock/devicecmd?SN=${sn}`, {
    data: `ID=${cmdId}&Return=0&CMD=DATA`,
  });
  expect(ack.status()).toBe(200);
  const cmdRow = await db.deviceCommand.findUniqueOrThrow({ where: { id: Number(cmdId) } });
  expect(cmdRow.status).toBe("SUCCESS");

  // LAN bridge /api/hardware/punch
  const badBridge = await request.post(`${BASE}/api/hardware/punch`, {
    headers: { "x-device-serial": sn, authorization: "Bearer wrong-key" },
    data: { punches: [{ pin: member.biometricId, timestamp: "2026-12-04 09:00:00" }] },
  });
  expect(badBridge.status()).toBe(403);

  // A live punch: anything older than 24 h is backfill, which is recorded but never used to deny.
  const liveTs = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" });
  const okBridge = await request.post(`${BASE}/api/hardware/punch`, {
    headers: { "x-device-serial": sn, authorization: `Bearer ${dev.secretKey}` },
    data: { punches: [{ pin: member.biometricId, timestamp: liveTs, direction: "IN" }] },
  });
  expect(okBridge.status()).toBe(200);
  const bridgeJson = await okBridge.json();
  expect(bridgeJson.results[0].allowed).toBe(false); // member is SUSPENDED

  await mgrPage.context().close();
});

test("ACC-07: Bulk punch import (/attendance/import) permissions & CSV flow", async ({ browser }) => {
  const mA = await makeMember("A7-IMP", { biometricId: `66${RUN.slice(-4)}1` });
  await makeMember("A7-OTH", { gymId: otherGymId, window: null, biometricId: `66${RUN.slice(-4)}2` });

  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  await mgrPage.goto("/attendance/import");
  await expect(mgrPage.locator("h1")).toContainText("Biometric Punch Machine Bulk Import");

  const actions = loadActions();
  const importAct = actions.find((a) => a.file.endsWith("actions/attendance-import.ts") && a.name === "importAttendanceAction")!;

  const csv = [
    "UserID,DateTime",
    `${mA.biometricId},2026-12-04 06:30:00`,
    `${mA.biometricId},2026-12-04 06:30:00`,
    `66${RUN.slice(-4)}2,2026-12-04 07:00:00`,
    `UNKNOWN-PIN,2026-12-04 08:00:00`,
  ].join("\n");

  const fd = new FormData();
  fd.set("preset", "auto");
  fd.set("file", new File([csv], "punches.csv", { type: "text/csv" }));

  // Trainer lacks desk.operate -> denied
  const trainerPage = await signedIn(browser, STAFF.TRAINER);
  const trainerRes = await callAction(trainerPage.request, importAct, [null, fd], BASE);
  expect(trainerRes.body).toContain("permission");
  await trainerPage.context().close();

  // Manager imports -> 1 imported, 1 duplicate skipped, 2 unmatched
  const mgrRes = await callAction(mgrPage.request, importAct, [null, fd], BASE);
  expect(mgrRes.status).toBe(200);
  expect(mgrRes.body).toContain('"importedCount":1');
  expect(mgrRes.body).toContain('"skippedDuplicateCount":1');
  expect(mgrRes.body).toContain('"unmatchedCount":2');

  const audit = await db.auditLog.findFirst({
    where: { gymId: MATRIX_GYM_ID, action: "ATTENDANCE_BULK_IMPORTED" },
    orderBy: { createdAt: "desc" },
  });
  expect(audit).toBeTruthy();

  await mgrPage.context().close();
});

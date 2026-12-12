import { expect, test, type Browser, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { randomInt } from "node:crypto";
import { MatrixGym, MATRIX_GYM_ID, staffLogin, STAFF, memberLink } from "./matrix-fixtures";
import { callAction, form, loadActions } from "./server-actions";
import { istAddDays, istDateKey, istToday } from "../src/shared/ist-date";
import { memberPassToken } from "../src/backend/member-auth";

loadEnvConfig(process.cwd());

test.describe.configure({ mode: "serial" });

const BASE = `http://localhost:${process.env.PLAYWRIGHT_PORT || "8890"}`;
const gym = new MatrixGym();
const db = gym.db;
const RUN = Date.now().toString(36).toUpperCase();
const today = istToday();
const day = (n: number) => istAddDays(today, n);
const phone = () => `9${String(randomInt(100_000_000, 999_999_999))}`;

let planId = "";
let siblingGymId = "";
let managerId = "";
const createdMembers: string[] = [];
const createdTrainers: string[] = [];
const createdSlots: string[] = [];

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();
  await staffLogin(page, email);
  return page;
}

test.beforeAll(async () => {
  await gym.capture();
  await gym.setTier("ENTERPRISE");
  for (const mod of ["multi_branch_hq", "trainer_payroll", "member_app_otp", "amenity_credits", "slot_booking"]) {
    await gym.setModule(mod, true);
  }

  const plan = await db.membershipPlan.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, isActive: true }, select: { id: true } });
  planId = plan.id;
  const mgr = await db.user.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, role: "BRANCH_MANAGER" }, select: { id: true } });
  managerId = mgr.id;

  const mainGym = await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { organizationId: true } });
  const sibling = await db.gym.findFirst({
    where: { organizationId: mainGym.organizationId, id: { not: MATRIX_GYM_ID }, isActive: true },
    select: { id: true },
  });
  if (sibling) {
    siblingGymId = sibling.id;
  } else {
    const created = await db.gym.upsert({
      where: { slug: "ent-e2e-branch-b" },
      create: {
        organizationId: mainGym.organizationId,
        name: "Enterprise Branch B",
        slug: "ent-e2e-branch-b",
        branchCode: "B2",
        planTier: "ENTERPRISE",
        subscriptionStatus: "ACTIVE",
        isActive: true,
        subscriptionStartsAt: day(-30),
        subscriptionEndsAt: day(365),
        graceEndsAt: day(370),
      },
      update: { organizationId: mainGym.organizationId, isActive: true },
      select: { id: true },
    });
    siblingGymId = created.id;
  }
});

test.afterAll(async () => {
  await db.member.updateMany({ where: { id: { in: createdMembers } }, data: { isArchived: true } });
  await db.trainer.updateMany({ where: { id: { in: createdTrainers } }, data: { isActive: false } });
  await db.gymSlot.updateMany({ where: { id: { in: createdSlots } }, data: { isActive: false } });
  await gym.restore();
});

test("E7-01: Multi-Branch HQ (/hq), switchBranch & Member Roaming", async ({ browser }) => {
  const ownerPage = await signedIn(browser, STAFF.CHAIN_OWNER);
  await ownerPage.goto("/hq");
  await expect(ownerPage.getByRole("main").getByText("Chain HQ")).toBeVisible();
  await expect(ownerPage.getByText("Branch comparison")).toBeVisible();

  const actions = loadActions();
  const switchAct = actions.find((a) => a.file.endsWith("actions/branch.ts") && a.name === "switchBranch")!;

  const sw1 = await callAction(ownerPage.request, switchAct, [siblingGymId], BASE);
  expect(sw1.body).toContain('"ok":true');
  expect(await db.auditLog.count({ where: { gymId: siblingGymId, action: "BRANCH_SWITCHED" } })).toBeGreaterThanOrEqual(1);

  // Roaming member on sibling branch checks in at default-gym
  const roamM = await db.member.create({
    data: { gymId: siblingGymId, memberId: `ROAM-${RUN}`, fullName: `Roam ${RUN}`, phoneNumber: phone(), isRoamingAllowed: true },
  });
  createdMembers.push(roamM.id);
  const sibPlan = await db.membershipPlan.findFirst({ where: { gymId: siblingGymId }, select: { id: true } })
    ?? await db.membershipPlan.create({ data: { gymId: siblingGymId, name: "Sib Plan", durationMonths: 1, durationUnit: "MONTHS", fee: 1000 }, select: { id: true } });
  const ms = await db.membership.create({
    data: { gymId: siblingGymId, memberId: roamM.id, planId: sibPlan.id, startDate: day(-5), endDate: day(25), fee: 1000 },
  });
  const pay = await db.payment.create({
    data: { gymId: siblingGymId, memberId: roamM.id, amount: 1000, mode: "CASH", method: "CASH", date: today, recordedById: managerId },
  });
  await db.paymentAllocation.create({ data: { paymentId: pay.id, membershipId: ms.id, amount: 1000 } });

  const noRoamM = await db.member.create({
    data: { gymId: siblingGymId, memberId: `NOROAM-${RUN}`, fullName: `NoRoam ${RUN}`, phoneNumber: phone(), isRoamingAllowed: false },
  });
  createdMembers.push(noRoamM.id);

  // Switch back to default-gym and test /api/kiosk/pass for both
  await callAction(ownerPage.request, switchAct, [MATRIX_GYM_ID], BASE);
  const okRoam = await ownerPage.request.post(`${BASE}/api/kiosk/pass`, { data: { pass: memberPassToken(roamM.id).token } });
  expect(okRoam.status()).toBe(200);
  expect((await okRoam.json()).allowed).toBe(true);

  const deniedNoRoam = await ownerPage.request.post(`${BASE}/api/kiosk/pass`, { data: { pass: memberPassToken(noRoamM.id).token } });
  expect(deniedNoRoam.status()).toBe(403);

  await ownerPage.context().close();
});

test("E7-02: Trainers, PT 12-session commission remainder, undo, cancel, trainer-portal & CSV payroll", async ({ browser }) => {
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const createTrainerAct = actions.find((a) => a.file.endsWith("actions/trainers.ts") && a.name === "createTrainer")!;
  const assignPtAct = actions.find((a) => a.file.endsWith("actions/trainers.ts") && a.name === "assignPtPackage")!;
  const logPtAct = actions.find((a) => a.file.endsWith("actions/trainers.ts") && a.name === "logPtSession")!;
  const undoPtAct = actions.find((a) => a.file.endsWith("actions/trainers.ts") && a.name === "undoLastPtSession")!;
  const cancelPtAct = actions.find((a) => a.file.endsWith("actions/trainers.ts") && a.name === "cancelPtPackage")!;

  const tName = `=Coach ${RUN}`; // Also tests CSV formula injection sanitization!
  await callAction(
    mgrPage.request,
    createTrainerAct,
    [null, form({ name: tName, phone: phone(), email: "", specialization: "Strength", baseMonthlySalary: "15000", ptCommissionPercent: "20" })],
    BASE
  );
  const trainer = await db.trainer.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, name: tName } });
  createdTrainers.push(trainer.id);

  const m = await db.member.create({
    data: { gymId: MATRIX_GYM_ID, memberId: `PTM-${RUN}`, fullName: `PT Client ${RUN}`, phoneNumber: phone() },
  });
  createdMembers.push(m.id);

  await callAction(
    mgrPage.request,
    assignPtAct,
    [null, form({ memberId: m.id, trainerId: trainer.id, totalSessions: "12", packageFee: "10000", startDate: istDateKey(), validityDays: "60" })],
    BASE
  );
  const pkg = await db.personalTrainingSession.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, trainerId: trainer.id, memberId: m.id } });
  expect(pkg.trainerCommissionAmount).toBe(2000);

  // Edit trainer % afterwards: snapshot on pkg must stay 2000
  await db.trainer.update({ where: { id: trainer.id }, data: { ptCommissionPercent: 50 } });

  // Log sessions 1..12
  for (let i = 1; i <= 12; i++) {
    const r = await callAction(mgrPage.request, logPtAct, [pkg.id, `Session ${i}`], BASE);
    expect(r.body).toContain('"ok":true');
  }
  const logs = await db.pTSessionLog.findMany({ where: { sessionId: pkg.id }, orderBy: { sessionNumber: "asc" } });
  expect(logs.length).toBe(12);
  expect(logs[0]!.commissionAmount).toBe(166.67);
  expect(logs[11]!.commissionAmount).toBe(166.63);

  // Undo session 12 -> PT_SESSION_UNDONE -> status back to ACTIVE
  const undoRes = await callAction(mgrPage.request, undoPtAct, [pkg.id], BASE);
  expect(undoRes.body).toContain('"ok":true');
  expect(await db.auditLog.count({ where: { gymId: MATRIX_GYM_ID, action: "PT_SESSION_UNDONE" } })).toBeGreaterThanOrEqual(1);

  // Cancel package -> PT_PACKAGE_CANCELLED
  await callAction(mgrPage.request, cancelPtAct, [pkg.id], BASE);
  const cancelledPkg = await db.personalTrainingSession.findUniqueOrThrow({ where: { id: pkg.id } });
  expect(cancelledPkg.status).toBe("CANCELLED");

  // Payroll CSV export + formula injection check
  const csvRes = await mgrPage.request.get(`${BASE}/api/reports/trainers?month=${istDateKey().slice(0, 7)}`);
  expect(csvRes.status()).toBe(200);
  const csvText = await csvRes.text();
  expect(csvText).toContain(`'=Coach ${RUN},`);
  await mgrPage.context().close();

  // Trainer Portal isolation: Trainer A cannot see Trainer B's client
  const trainerPage = await signedIn(browser, STAFF.TRAINER);
  await trainerPage.goto("/trainer-portal");
  expect(await trainerPage.content()).not.toContain(`PT Client ${RUN}`);
  await trainerPage.context().close();
});

test("E7-03: Member PWA App (/m/login, /m/auth/link, /m/pass, /m)", async ({ browser }) => {
  const m = await db.member.create({
    data: { gymId: MATRIX_GYM_ID, memberId: `PWA-${RUN}`, fullName: `PWA Member ${RUN}`, phoneNumber: phone() },
  });
  createdMembers.push(m.id);
  await db.membership.create({
    data: { gymId: MATRIX_GYM_ID, memberId: m.id, planId, startDate: day(-5), endDate: day(25), fee: 1000 },
  });

  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();

  // Magic link signs in and redirects to /m
  await page.goto(memberLink(m.id));
  await expect(page).toHaveURL(/\/m$/);
  await expect(page.locator("body")).toContainText(`PWA Member ${RUN}`);

  // Rotating pass endpoint returns signed MP1 token JSON
  const passRes = await page.request.get("/m/pass");
  expect(passRes.status()).toBe(200);
  const passJson = (await passRes.json()) as { token?: string; expiresAt?: number };
  expect(passJson.token).toMatch(new RegExp(`^MP1\\.${m.id}\\.`));
  expect(typeof passJson.expiresAt).toBe("number");

  await ctx.close();
});

test("E7-04: Amenity Credits & 1-Hour Slot Manager (/settings/slots)", async ({ browser }) => {
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const grantAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "grantAmenityCredits")!;
  const redeemAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "redeemAmenityCredit")!;
  const createSlotAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "createGymSlot")!;
  const assignSlotAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "assignMemberSlot")!;

  const m1 = await db.member.create({ data: { gymId: MATRIX_GYM_ID, memberId: `AM1-${RUN}`, fullName: `Amenity 1 ${RUN}`, phoneNumber: phone(), gender: "FEMALE" } });
  const m2 = await db.member.create({ data: { gymId: MATRIX_GYM_ID, memberId: `AM2-${RUN}`, fullName: `Amenity 2 ${RUN}`, phoneNumber: phone(), gender: "FEMALE" } });
  createdMembers.push(m1.id, m2.id);

  // Grant 1 STEAM credit, redeem 1 -> succeeds, redeem 2nd -> fails
  const gRes = await callAction(mgrPage.request, grantAct, [{ memberId: m1.id, amenityType: "STEAM", credits: 1, expiresAt: day(30).toISOString() }], BASE);
  expect(gRes.body).toContain('"ok":true');

  const r1 = await callAction(mgrPage.request, redeemAct, [{ memberId: m1.id, amenityType: "STEAM" }], BASE);
  expect(r1.body).toContain('"ok":true');
  const r2 = await callAction(mgrPage.request, redeemAct, [{ memberId: m1.id, amenityType: "STEAM" }], BASE);
  expect(r2.body).toContain('"ok":false');

  // Create 1-hour slot (maxCapacity = 1)
  const slotName = `Ladies Hour ${RUN}`;
  const sRes = await callAction(mgrPage.request, createSlotAct, [{ name: slotName, startMinuteIst: 600, endMinuteIst: 660, maxCapacity: 1, ladiesOnly: true }], BASE);
  expect(sRes.body).toContain('"ok":true');
  const slot = await db.gymSlot.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, name: slotName } });
  createdSlots.push(slot.id);

  const a1 = await callAction(mgrPage.request, assignSlotAct, [m1.id, slot.id], BASE);
  expect(a1.body).toContain('"ok":true');
  const a2 = await callAction(mgrPage.request, assignSlotAct, [m2.id, slot.id], BASE);
  expect(a2.body).toContain('"ok":false');
  expect(a2.body).toContain("capacity");

  await mgrPage.goto("/settings/slots");
  await expect(mgrPage.locator("body")).toContainText(slotName);
  await mgrPage.context().close();
});

import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { callAction, form, loadActions, type ActionEntry } from "./server-actions";
import { MatrixGym, MATRIX_GYM_ID, staffLogin, STAFF } from "./matrix-fixtures";

/**
 * TEN-07 strict cross-tenant isolation.
 *
 * Signed in as Gym A staff, every compiled server action and every id-taking URL is
 * called with Gym B's ids (member, membership, payment, receipt, device, PT package,
 * lead, plan, staff, claim, expense, POS, slot, milestone, attendance…). The gym is
 * resolved only from the verified session, so:
 *   - Gym B's rows are byte-for-byte unchanged (md5 of every gym-scoped table),
 *   - no Gym A row starts pointing at a Gym B id,
 *   - no response carries Gym B member data.
 * Gym B is the sibling branch in the same organisation (the classic leak); the chain
 * owner is also checked against a gym outside the organisation.
 */

test.describe.configure({ mode: "serial" });

const NL = String.fromCharCode(10);
const GYM_A = MATRIX_GYM_ID;
const GYM_B = "aimrix-tvm";
const fx = (n: number) => `7e57a1d0-0000-4000-8000-${String(n).padStart(12, "0")}`;
const db = new PrismaClient();
const gymA = new MatrixGym();
type Ids = Record<string, string>;
let A: Ids; let B: Ids; let secrets: string[] = [];
let payrollB = ""; let snapshotBefore = ""; let crossBefore = 0;

async function firstId(model: string, gymId: string, where: object = {}): Promise<string | undefined> {
  const row = await (db as unknown as Record<string, { findFirst: (q: object) => Promise<{ id: string } | null> }>)[model].findFirst({ where: { gymId, ...where }, select: { id: true }, orderBy: { id: "asc" } });
  return row?.id;
}

/** Gym B needs one of everything an action can address; missing kinds are added once (fixed ids, reused by later runs). */
async function ensureGymB(): Promise<Ids> {
  const member = (await db.member.findFirst({ where: { gymId: GYM_B, isArchived: false }, orderBy: { createdAt: "asc" } }))!;
  const membership = (await db.membership.findFirst({ where: { gymId: GYM_B, memberId: member.id } })) ?? (await db.membership.findFirstOrThrow({ where: { gymId: GYM_B } }));
  const staff = await db.user.findFirstOrThrow({ where: { gymId: GYM_B } });
  const now = new Date();
  const later = new Date(now.getTime() + 30 * 86_400_000);
  const upsert = async (model: string, id: string, data: object) => {
    const delegate = (db as unknown as Record<string, { upsert: (q: object) => Promise<unknown> }>)[model];
    await delegate.upsert({ where: { id }, create: { id, gymId: GYM_B, ...data }, update: {} });
    return id;
  };
  const trainer = await upsert("trainer", fx(1), { name: "Isolation Fixture Trainer", phone: "9000099001" });
  const pt = await upsert("personalTrainingSession", fx(2), { trainerId: trainer, memberId: member.id, totalSessions: 10, startDate: now, endDate: later, packageFee: 1000, trainerCommissionAmount: 100 });
  const device = await upsert("biometricDevice", fx(3), { serialNumber: "ISO-FIXTURE-TVM-1", deviceName: "Isolation fixture gate" });
  const claim = await upsert("paymentClaim", fx(4), { memberId: member.id, membershipId: membership.id, amount: 1, utr: "909090909090" });
  const expense = await upsert("gymExpense", fx(5), { category: "OTHER", title: "Isolation fixture", amount: 1, paymentMode: "CASH", expenseDate: now, recordedById: staff.id, idempotencyKey: "iso-fixture-expense" });
  const posItem = await upsert("posItem", fx(6), { name: "Isolation water", category: "WATER", unitPrice: 20 });
  const posSale = await upsert("posSale", fx(7), { itemId: posItem, itemName: "Isolation water", unitPrice: 20, totalAmount: 20, paymentMode: "CASH", soldById: staff.id, idempotencyKey: "iso-fixture-sale" });
  const slot = await upsert("gymSlot", fx(8), { name: "Isolation slot", maxCapacity: 10, startMinuteIst: 360, endMinuteIst: 420 });
  const milestone = await upsert("onboardingMilestone", fx(9), { memberId: member.id, dayNumber: 99, title: "Isolation milestone", description: "fixture", dueDate: later });
  const attendance = await upsert("attendance", fx(10), { memberId: member.id, date: "2026-01-01" });
  const freeze = await upsert("membershipFreeze", fx(11), { membershipId: membership.id, startDate: later, endDate: new Date(later.getTime() + 7 * 86_400_000), days: 7, createdById: staff.id, idempotencyKey: "iso-fixture-freeze" });
  return {
    gym: GYM_B, member: member.id, membership: membership.id, staff: staff.id, trainer, pt, device, claim, expense, posItem, posSale, slot, milestone, attendance, freeze,
    payment: (await firstId("payment", GYM_B))!, lead: (await firstId("lead", GYM_B))!, plan: (await firstId("membershipPlan", GYM_B))!,
  };
}

async function gymAIds(): Promise<Ids> {
  return {
    member: (await firstId("member", GYM_A, { isArchived: false }))!, lead: (await firstId("lead", GYM_A))!, plan: (await firstId("membershipPlan", GYM_A, { isActive: true }))!,
    trainer: (await firstId("trainer", GYM_A, { isActive: true }))!,
  };
}

async function gymTables(): Promise<string[]> {
  const rows = await db.$queryRaw<{ table_name: string }[]>`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'gymId' ORDER BY table_name`;
  return rows.map((r) => r.table_name);
}

/** md5 of every Gym B row in every gym-scoped table, plus the gym row and its payment allocations. */
async function snapshotGymB(): Promise<string> {
  const parts: string[] = [];
  for (const table of await gymTables()) {
    const [row] = await db.$queryRawUnsafe<{ h: string; n: number }[]>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h, count(*)::int AS n FROM "${table}" t WHERE t."gymId" = $1`, GYM_B);
    parts.push(`${table}:${row.n}:${row.h}`);
  }
  const [gym] = await db.$queryRawUnsafe<{ h: string }[]>(`SELECT md5(g::text) AS h FROM "Gym" g WHERE g.id = $1`, GYM_B);
  const [alloc] = await db.$queryRawUnsafe<{ h: string }[]>(`SELECT md5(coalesce(string_agg(a::text, '|' ORDER BY a::text), '')) AS h FROM "PaymentAllocation" a JOIN "Payment" p ON p.id = a."paymentId" WHERE p."gymId" = $1`, GYM_B);
  return [...parts, `Gym:${gym.h}`, `PaymentAllocation:${alloc.h}`].join("\n");
}

/** Gym A rows whose text columns hold the id of any Gym B row (a cross-tenant link). */
async function crossLinks(): Promise<number> {
  const tables = await gymTables();
  const ids = new Set<string>([GYM_B]);
  for (const table of tables) for (const r of await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id::text AS id FROM "${table}" WHERE "gymId" = $1`, GYM_B)) ids.add(r.id);
  let total = 0;
  for (const table of tables) {
    const cols = await db.$queryRawUnsafe<{ column_name: string }[]>(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND data_type IN ('text', 'character varying', 'uuid') AND column_name NOT IN ('id', 'gymId')`, table);
    if (!cols.length) continue;
    const cond = cols.map((c) => `t."${c.column_name}"::text = ANY($2)`).join(" OR ");
    const [row] = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table}" t WHERE t."gymId" = $1 AND (${cond})`, GYM_A, [...ids]);
    total += row.n;
  }
  return total;
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const inDays = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * 86_400_000));

/** Forged calls per action: Gym B ids where the action takes an id, valid in every other respect. */
function forgedCalls(): Record<string, unknown[][]> {
  const unique = randomUUID().slice(0, 8);
  return {
    checkIn: [[B.member]],
    checkOut: [[B.attendance]],
    switchBranch: [[B.gym]],
    toggleDevice: [[B.device]], rotateDeviceKey: [[B.device]], pushAccessListToDevice: [[B.device]],
    updateMemberAccess: [[B.member, {}, form({ suspended: "true", isRoamingAllowed: "false" })]],
    freezeMembershipAction: [[null, form({ membershipId: B.membership, memberId: B.member, startDate: inDays(40), endDate: inDays(47), reason: "Isolation probe" })]],
    unfreezeMembershipAction: [[null, form({ freezeId: B.freeze, memberId: B.member })]],
    createLead: [[{}, form({ name: "Isolation Probe Lead", phone: `90000${unique.replace(/\D/g, "").padEnd(5, "1").slice(0, 5)}`, source: "WALK_IN", assignedTrainerId: B.trainer })]],
    updateLeadStatus: [[B.lead, "CONTACTED", {}]],
    markLeadContacted: [[B.lead]],
    assignLeadTrainer: [[B.lead, A.trainer], [A.lead, B.trainer]],
    createMember: [[{}, form({ memberId: "ISO-PROBE-1", fullName: "Isolation Probe Member", phoneNumber: "9000077001", planId: B.plan, startDate: today(), discount: "0", amountPaid: "0", paymentMethod: "CASH", idempotencyKey: randomUUID() })], [{}, form({ memberId: "ISO-PROBE-2", fullName: "Isolation Probe Member", phoneNumber: "9000077002", planId: A.plan, referredByMemberId: B.member, startDate: today(), discount: "0", amountPaid: "0", paymentMethod: "CASH", idempotencyKey: randomUUID() })]],
    updateMemberProfile: [[{}, form({ id: B.member, fullName: "Isolation Probe", phoneNumber: "9000077003" })]],
    renewMembership: [[{}, form({ memberId: B.member, planId: A.plan, discount: "0", amountPaid: "0", idempotencyKey: randomUUID() })], [{}, form({ memberId: A.member, planId: B.plan, discount: "0", amountPaid: "0", idempotencyKey: randomUUID() })]],
    rejectPaymentClaim: [[B.claim]],
    recordPayment: [[{}, form({ membershipId: B.membership, mode: "CASH", isSplitPayment: "false", amount: "1", date: today(), idempotencyKey: randomUUID() })], [{}, form({ ptPackageId: B.pt, mode: "CASH", isSplitPayment: "false", amount: "1", date: today(), idempotencyKey: randomUUID() })]],
    voidPayment: [[{}, form({ paymentId: B.payment, reason: "Isolation probe" })]],
    cancelMembershipPlan: [[{}, form({ membershipId: B.membership, reason: "Isolation probe" })]],
    voidGymExpense: [[form({ id: B.expense, month: today().slice(0, 7) })]],
    markGoogleReviewAskedAction: [[B.member]],
    logRetentionFollowUpAction: [[{}, form({ memberId: B.member, type: "ABSENCE", channel: "WHATSAPP", notes: "Isolation probe" })]],
    toggleMembershipPlan: [[B.plan, false]],
    editMembershipPlan: [[form({ id: B.plan, name: "Isolation Probe", durationUnit: "MONTHS", duration: "1", durationMonths: "1", fee: "1" })]],
    createStaff: [[{}, form({ name: "Isolation Probe", email: `iso-probe-${unique}@example.test`, role: "TRAINER", trainerId: B.trainer })]],
    updateStaff: [[B.staff, {}, form({ role: "FRONT_DESK", trainerId: "" })]],
    resetStaffPassword: [[B.staff]],
    setStaffActive: [[B.staff, false]],
    saveDietPlanAction: [[B.member, { goal: "FAT_LOSS", diet: "VEG" }]],
    updateMemberMetrics: [[B.member, { heightCm: 170, weightKg: 70, fitnessGoal: "FAT_LOSS", dietPreference: "VEG" }]],
    completeOnboardingMilestone: [[B.milestone, "Isolation probe"]],
    recordPosSale: [[{ itemId: B.posItem, quantity: 1, paymentMode: "CASH", idempotencyKey: randomUUID() }]],
    voidPosSale: [[B.posSale, "Isolation probe"]],
    grantAmenityCredits: [[{ memberId: B.member, amenityType: "STEAM", credits: 1, expiresAt: inDays(30), notes: "Isolation probe" }]],
    redeemAmenityCredit: [[{ memberId: B.member, amenityType: "STEAM", notes: "Isolation probe" }]],
    assignMemberSlot: [[B.member, null], [A.member, B.slot]],
    toggleTrainerActive: [[B.trainer]],
    assignPtPackage: [[{}, form({ memberId: B.member, trainerId: A.trainer, totalSessions: "5", packageFee: "0", startDate: today(), validityDays: "30" })], [{}, form({ memberId: A.member, trainerId: B.trainer, totalSessions: "5", packageFee: "0", startDate: today(), validityDays: "30" })]],
    logPtSession: [[B.pt]], undoLastPtSession: [[B.pt]], cancelPtPackage: [[B.pt]],
    recordPosCart: [[{ cartKey: randomUUID(), paymentMode: "CASH", reference: "", lines: [{ itemId: B.posItem, quantity: 1 }] }]],
    updatePosItem: [[{ itemId: B.posItem, unitPrice: 1, isActive: false }]],
    saveSalary: [[{ type: "TRAINER", id: B.trainer, salary: 1, commissionPercent: 1, payType: "MONTHLY", dailyRate: 0, joinedOn: today(), leftOn: null }], [{ type: "STAFF", id: B.staff, salary: 1, commissionPercent: null, payType: "DAILY", dailyRate: 1, joinedOn: today(), leftOn: null }]],
    runPayroll: [[{ month: today().slice(0, 7), paymentMode: "CASH", bonusNote: "", items: [{ key: `TRAINER:${B.trainer}`, bonus: 1, days: null }, { key: `STAFF:${B.staff}`, bonus: 1, days: 31 }] }]],
    undoPayrollPayment: [[payrollB]],
  };
}

/** Actions that take no tenant-addressable id: they act on the session's gym only (static test: gymId never read from input). */
const SESSION_ONLY: Record<string, string> = {
  logout: "own session", reportUiError: "telemetry", submitRateCardLead: "public form, gym from public slug", requestMemberOtp: "member sign-in by phone", verifyMemberOtp: "member sign-in by phone",
  memberLogout: "own member session", pickMemberAccount: "signed token", submitPaymentClaim: "signed pay-link token", changeOwnPassword: "own account",
  addDevice: "creates in session gym", createInstagramPostAction: "creates in session gym", syncInstagramPostsAction: "session gym", submitCashCloseAction: "session gym",
  importAttendanceAction: "session gym (file rows matched within gym)", updateGymSettings: "session gym", updateAdmissionFee: "session gym", updatePaymentSettings: "session gym",
  addMembershipPlan: "session gym", updatePayrollSettings: "session gym", updateFeatureSettings: "session gym", updateGrowthSettings: "session gym", updateRetentionTemplates: "session gym", updateDiscountCap: "session gym", updateRenewalSettings: "session gym",
  createPosItem: "session gym", createGymSlot: "session gym", createTrainer: "session gym", recordGymExpense: "session gym", saveRolePermissions: "session gym",
  $$RSC_SERVER_ACTION_0: "inline page action: ids are server-bound and encrypted, it delegates to a named action probed above", $$RSC_SERVER_ACTION_1: "inline page action (see above)",
};

async function expectNoLeak(label: string, body: string) {
  for (const secret of secrets) expect(body.includes(secret), `${label} leaked Gym B data (${secret})`).toBe(false);
}

test.beforeAll(async () => {
  await gymA.capture(); // every module on in Gym A, so a module lock never masks a missing tenant check
  B = await ensureGymB();
  A = await gymAIds();
  const memberB = await db.member.findUniqueOrThrow({ where: { id: B.member }, select: { fullName: true, phoneNumber: true } });
  const nameInA = await db.member.count({ where: { gymId: GYM_A, fullName: memberB.fullName } });
  // Gym B member contact data, plus names that exist only in Gym B's fixtures.
  secrets = [memberB.phoneNumber, ...(nameInA ? [] : [memberB.fullName]), "Isolation Fixture Trainer", "Isolation water", "Isolation slot", "Isolation milestone", "ISO-FIXTURE-TVM-1"];
  const paid = { gymId: GYM_B, month: today().slice(0, 7), payeeType: "TRAINER", payeeId: B.trainer };
  payrollB = (await db.payrollPayment.upsert({
    where: { gymId_month_payeeType_payeeId: paid },
    create: { ...paid, payeeName: "Isolation Fixture Trainer", baseSalary: 1, totalAmount: 1, paymentMode: "CASH", paidById: B.staff },
    update: {},
  })).id;
  snapshotBefore = await snapshotGymB();
  crossBefore = await crossLinks();
});
test.afterAll(async () => { await gymA.restore(); await db.$disconnect(); });

test("every server action refuses Gym B ids from a Gym A manager", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  await staffLogin(page, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const calls = forgedCalls();
  const uncovered = actions.filter((a) => !calls[a.name] && !SESSION_ONLY[a.name]).map((a) => `${a.name} (${a.file})`);
  expect(uncovered, "every compiled action is either probed with Gym B ids or documented as session-only").toEqual([]);

  const byName = new Map<string, ActionEntry>(actions.map((a) => [a.name, a]));
  // A refused call either returns the action's own error ({ ok: false } / { error }) or, when the action
  // throws (e.g. "Member not found"), Next answers 500 with an opaque digest and no message. Both are refusals;
  // what matters is that nothing changed and nothing leaked, asserted below.
  const report: string[] = [];
  for (const [name, variants] of Object.entries(calls)) {
    const action = byName.get(name);
    if (!action) continue; // not reachable from any page in this build
    for (const args of variants) {
      const { status, body } = await callAction(page.request, action, args, baseURL!);
      const result = body.split(NL).find((line) => /^1:/.test(line))?.slice(2, 160) ?? (status === 500 ? "thrown (digest only)" : "");
      report.push(`${String(status).padEnd(4)}${name.padEnd(30)}${result}`);
      await expectNoLeak(name, body);
      if (status === 500) expect(body, `${name} must not expose an error message`).not.toMatch(/not found|prisma|stack|at \w+ \(/i);
    }
  }
  await test.info().attach("forged-action-results.txt", { body: report.join(NL), contentType: "text/plain" });
  console.log(report.join(NL));
  expect(report.length).toBeGreaterThanOrEqual(45);
  expect(await snapshotGymB(), "Gym B rows unchanged by every forged action").toBe(snapshotBefore);
  expect(await crossLinks(), "no Gym A row now points at a Gym B id").toBe(crossBefore);
});

async function expectNoResultsFor(page: Page, label: string, memberId: string) {
  await expect(page.locator(`a[href="/members/${memberId}"]`), `${label}: no link to the Gym B member`).toHaveCount(0);
  await expectNoLeak(label, await page.locator("main").innerText());
}

async function expectRefusedUrl(page: Page, path: string) {
  const response = await page.request.get(path, { maxRedirects: 0, failOnStatusCode: false });
  const body = await response.text();
  await expectNoLeak(path, body);
  expect([200, 403, 404, 307, 308, 302, 303], `${path} → ${response.status()}`).toContain(response.status());
}

test("every id-taking page and route refuses Gym B ids", async ({ page }) => {
  await staffLogin(page, STAFF.BRANCH_MANAGER);
  for (const path of [
    `/members/${B.member}`, `/members/${B.member}/edit`, `/receipts/${B.payment}`, `/api/receipts/${B.payment}`,
    `/trainer-portal/members/${B.member}`, `/memberships/renew?memberId=${B.member}`, `/payments/new?membershipId=${B.membership}`,
    `/api/reports/trainers?trainerId=${B.trainer}`, `/api/export/members?gymId=${B.gym}`, `/api/export/profit-loss?month=${today().slice(0, 7)}&gymId=${B.gym}`,
  ]) await expectRefusedUrl(page, path);
  // The member list never shows Gym B, even when asked for it (the search box echoes the query, so read the results).
  await page.goto(`/members?gymId=${B.gym}&q=${encodeURIComponent(secrets[0])}`);
  await expectNoResultsFor(page, "/members search", B.member);
});

test("a forged branch cookie does not move a manager into another branch", async ({ page, baseURL }) => {
  await staffLogin(page, STAFF.BRANCH_MANAGER);
  await page.context().addCookies([{ name: "active_gym", value: B.gym, url: baseURL! }]);
  await page.goto(`/members?q=${encodeURIComponent(secrets[0])}`);
  await expectNoResultsFor(page, "/members with forged active_gym", B.member);
  await expectRefusedUrl(page, `/members/${B.member}`);
});

test("a chain owner cannot reach a gym outside the organisation", async ({ page, baseURL }) => {
  const outside = await db.gym.findFirstOrThrow({ where: { organizationId: null, isActive: true, members: { some: {} } }, select: { id: true } });
  const outsideMember = await db.member.findFirstOrThrow({ where: { gymId: outside.id }, select: { id: true, phoneNumber: true } });
  await staffLogin(page, STAFF.CHAIN_OWNER);
  const switchBranch = loadActions().find((a) => a.name === "switchBranch")!;
  const result = await callAction(page.request, switchBranch, [outside.id], baseURL!);
  expect(result.body).toContain('"ok":false');
  await page.context().addCookies([{ name: "active_gym", value: outside.id, url: baseURL! }]);
  await page.goto(`/members?q=${encodeURIComponent(outsideMember.phoneNumber)}`);
  await expect(page.locator(`a[href="/members/${outsideMember.id}"]`)).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toContain(outsideMember.phoneNumber);
  const direct = await page.request.get(`/members/${outsideMember.id}`, { maxRedirects: 0, failOnStatusCode: false });
  expect(await direct.text()).not.toContain(outsideMember.phoneNumber);
});

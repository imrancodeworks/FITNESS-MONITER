import { expect, test, type Browser, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { randomInt } from "node:crypto";
import { MatrixGym, MATRIX_GYM_ID, staffLogin, STAFF } from "./matrix-fixtures";
import { callAction, form, loadActions } from "./server-actions";
import { istAddDays, istToday } from "../src/shared/ist-date";
import { signPayToken } from "../src/backend/receipt-link";

loadEnvConfig(process.cwd());

/**
 * Section 4 (core gym operations) through the real UI of the production build: the member list
 * keeps its filters across the detail page, import/export guards, split payments and the GST
 * receipt, the public pay link and claim review, renewals and the dues queues, the front-desk
 * discount cap and freeze/unfreeze. Service-level edge cases (concurrency, every payment mode,
 * cross-gym UTRs, CSV parsing) live in tests/core-operations.test.ts.
 */

test.describe.configure({ mode: "serial" });

const BASE = `http://localhost:${process.env.PLAYWRIGHT_PORT || "8890"}`;
const gym = new MatrixGym();
const db = gym.db;
const RUN = Date.now().toString(36).toUpperCase();
const TAG = `Core E2E ${RUN}`;
const startedAt = new Date();
const today = istToday();
const day = (n: number) => istAddDays(today, n);
const phone = () => `9${String(randomInt(0, 999_999_999)).padStart(9, "0")}`;
const CAP_KEY = "maxFrontDeskDiscountPercent";

let planId = "";
let previousCap: string | null = null;
let previousUpi: { upiId: string; upiMerchantName: string } | null = null;
const ids: Record<"partial" | "expiring" | "lapsed" | "freeze" | "formulaCmd" | "formulaSum", { member: string; membership: string | null }> = {} as never;

async function makeMember(key: keyof typeof ids, name: string, window: { start: number; end: number } | null, fee = 3000) {
  const member = await db.member.create({ data: { gymId: MATRIX_GYM_ID, memberId: `CE2E-${RUN}-${key}`.slice(0, 30), fullName: name, phoneNumber: phone() } });
  const membership = window
    ? await db.membership.create({ data: { gymId: MATRIX_GYM_ID, memberId: member.id, planId, startDate: day(window.start), endDate: day(window.end), fee } })
    : null;
  ids[key] = { member: member.id, membership: membership?.id ?? null };
}

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext({ baseURL: BASE })).newPage();
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
  await staffLogin(page, email);
  return page;
}

const auditCount = (action: string, entityId?: string) =>
  db.auditLog.count({ where: { gymId: MATRIX_GYM_ID, action, createdAt: { gte: startedAt }, ...(entityId ? { entityId } : {}) } });

test.beforeAll(async () => {
  await gym.capture();
  previousCap = (await db.setting.findUnique({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: CAP_KEY } }, select: { value: true } }))?.value ?? null;
  previousUpi = await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { upiId: true, upiMerchantName: true } });
  // The pay link only takes a UTR when the gym can be paid by UPI.
  if (!previousUpi.upiId) await db.gym.update({ where: { id: MATRIX_GYM_ID }, data: { upiId: "coreops-e2e@okaxis", upiMerchantName: "Core Ops E2E" } });
  const plan = await db.membershipPlan.create({ data: { gymId: MATRIX_GYM_ID, name: `${TAG} Monthly`, durationUnit: "MONTHS", durationMonths: 1, fee: 3000, order: 999 } });
  planId = plan.id;
  await makeMember("partial", `${TAG} Partial`, { start: -2, end: 27 });
  await makeMember("expiring", `${TAG} Expiring`, { start: -27, end: 3 });
  await makeMember("lapsed", `${TAG} Lapsed`, { start: -50, end: -20 });
  await makeMember("freeze", `${TAG} Freeze`, { start: -5, end: 25 }, 0);
  await makeMember("formulaCmd", `=cmd|' /C calc'!A0 ${RUN}`, null);
  await makeMember("formulaSum", `+SUM(1,2) ${RUN}`, null);
});

test.afterAll(async () => {
  await db.member.updateMany({ where: { id: { in: Object.values(ids).map((v) => v.member) } }, data: { isArchived: true } });
  if (planId) await db.membershipPlan.update({ where: { id: planId }, data: { isActive: false } });
  if (previousCap === null) await db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: CAP_KEY } });
  else await db.setting.update({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: CAP_KEY } }, data: { value: previousCap } });
  if (previousUpi) await db.gym.update({ where: { id: MATRIX_GYM_ID }, data: previousUpi });
  await gym.restore();
});

test("4.1 member list: search + status filter survive the detail page and Back", async ({ browser }) => {
  const page = await signedIn(browser, STAFF.BRANCH_MANAGER);
  await page.goto("/members");
  const search = page.getByRole("search");
  await search.getByPlaceholder("Search members...").fill(TAG);
  await search.getByLabel("Membership status").selectOption("expiring");
  await search.getByRole("button", { name: "Apply" }).click();
  await page.waitForURL(/status=expiring/);
  const listUrl = new URL(page.url());
  expect(listUrl.searchParams.get("q")).toBe(TAG);

  const main = page.getByRole("main");
  await expect(main.getByText(`${TAG} Expiring`)).toBeVisible();
  await expect(main.getByText(`${TAG} Partial`)).toHaveCount(0);
  await expect(main.getByText(`${TAG} Lapsed`)).toHaveCount(0);

  await main.getByRole("link", { name: /view details/i }).first().click();
  await page.waitForURL(new RegExp(`/members/${ids.expiring.member}`));
  await page.getByRole("link", { name: /back to members/i }).click();
  await page.waitForURL((u) => u.pathname === "/members");
  const back = new URL(page.url());
  expect(back.searchParams.get("q")).toBe(TAG);
  expect(back.searchParams.get("status")).toBe("expiring");
  await expect(page.getByRole("main").getByText(`${TAG} Expiring`)).toBeVisible();

  // Browser history keeps the same list too.
  await page.getByRole("main").getByRole("link", { name: /view details/i }).first().click();
  await page.waitForURL(/\/members\/[0-9a-f-]{36}/);
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/members");
  expect(new URL(page.url()).searchParams.get("status")).toBe("expiring");

  // Other filters: lapsed is "expired", the plan-less formula members are "No plan".
  await page.goto(`/members?q=${encodeURIComponent(TAG)}&status=expired`);
  await expect(page.getByRole("main").getByText(`${TAG} Lapsed`)).toBeVisible();
  await expect(page.getByRole("main").getByText(`${TAG} Partial`)).toHaveCount(0);

  // Pagination keeps the filter (25 a page).
  await page.goto("/members?status=all&page=2");
  const prev = page.getByRole("link", { name: /prev/i });
  if (await prev.count()) expect(await prev.first().getAttribute("href")).toMatch(/status=all|^\/members(\?|$)/);
  // A forged back= cannot send the user off the members list.
  await page.goto(`/members/${ids.expiring.member}?back=${encodeURIComponent("https://evil.example/members")}`);
  expect(await page.getByRole("link", { name: /back to members/i }).getAttribute("href")).toBe("/members");
  await page.context().close();
});

test("4.1 import/export: front desk refused; export neutralises formulas and is audited; duplicate CSV blocked", async ({ browser }) => {
  const desk = await signedIn(browser, STAFF.FRONT_DESK);
  const deskExport = await desk.request.get("/api/export/members", { maxRedirects: 0 });
  expect([401, 403]).toContain(deskExport.status());
  const deskImport = await desk.request.post("/api/members/import", { multipart: { action: "preview", file: { name: "m.csv", mimeType: "text/csv", buffer: Buffer.from("Full Name,Phone\nA,9876543210\n") } }, maxRedirects: 0 });
  expect([401, 403]).toContain(deskImport.status());
  await desk.goto("/members/import");
  await desk.waitForURL((u) => u.pathname !== "/members/import"); // streamed redirect lands client-side
  await desk.context().close();

  const manager = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const exportsBefore = await auditCount("MEMBERS_EXPORTED");
  const res = await manager.request.get("/api/export/members");
  expect(res.status()).toBe(200);
  const csv = await res.text();
  const cmdLine = csv.split(/\r?\n/).find((l) => l.includes(`calc'!A0 ${RUN}`));
  const sumLine = csv.split(/\r?\n/).find((l) => l.includes(`SUM(1,2) ${RUN}`));
  expect(cmdLine, "formula member exported").toBeTruthy();
  expect(sumLine, "formula member exported").toBeTruthy();
  // Every cell that could start a formula carries a leading apostrophe.
  expect(cmdLine).toMatch(/(^|,)"?'=cmd/);
  expect(sumLine).toMatch(/(^|,)"?'\+SUM/);
  expect(csv).not.toMatch(/(^|,)"?=cmd/m);
  await expect.poll(() => auditCount("MEMBERS_EXPORTED")).toBe(exportsBefore + 1);

  const before = await db.member.count({ where: { gymId: MATRIX_GYM_ID } });
  const taken = await db.member.findUniqueOrThrow({ where: { id: ids.partial.member }, select: { memberId: true } });
  const p = phone();
  const row = (name: string, ph: string, code: string) =>
    [name, ph, "Male", `${TAG} Monthly`, "2026-12-01", "2027-01-01", "1000", "0", "", code].map((v) => `"${v}"`).join(",");
  const file = [
    '"Full Name","Phone","Gender","Plan Name","Start Date (YYYY-MM-DD)","Expiry Date (YYYY-MM-DD)","Amount Paid","Pending Balance","Biometric ID","Member ID"',
    row(`Dup One ${RUN}`, p, `CE2E-${RUN}-X1`),
    row(`Dup Two ${RUN}`, p, `CE2E-${RUN}-X2`),
    row(`Code Clash ${RUN}`, phone(), taken.memberId),
    row(`Code One ${RUN}`, phone(), `CE2E-${RUN}-Y`),
    row(`Code Two ${RUN}`, phone(), `ce2e-${RUN}-y`),
  ].join("\r\n");
  const commit = await manager.request.post("/api/members/import", { multipart: { action: "commit", file: { name: "dupes.csv", mimeType: "text/csv", buffer: Buffer.from(file) } } });
  expect(commit.status()).toBe(422);
  const body = (await commit.json()) as { errorCount: number };
  expect(body.errorCount).toBe(5);
  expect(await db.member.count({ where: { gymId: MATRIX_GYM_ID } })).toBe(before);
  await manager.context().close();
});

test("4.2 split cash + UPI part-payment: GST split on the server, receipt renders", async ({ browser }) => {
  const page = await signedIn(browser, STAFF.BRANCH_MANAGER);
  await page.goto(`/payments/new?membershipId=${ids.partial.membership}`);
  await page.getByRole("switch", { name: "Split payment between cash and UPI" }).click();
  await page.getByLabel(/cash portion/i).fill("1000");
  await page.getByLabel(/upi portion/i).fill("500");
  await page.getByRole("button", { name: /^confirm/i }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Yes, record" }).click();
  await page.waitForURL(/\/receipts\/[0-9a-f-]{36}/);
  // The receipt document may be framed by this origin only; every other page stays unframeable.
  const doc = await page.request.get(new URL(page.url()).pathname.replace("/receipts/", "/api/receipts/") + "?embed=1");
  expect(doc.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  expect(doc.headers()["content-security-policy"]).toContain("frame-ancestors 'self'");
  expect((await page.request.get("/members")).headers()["x-frame-options"]).toBe("DENY");
  const receipt = page.frameLocator("iframe").locator("body");
  await expect(receipt).toContainText(/1,500/);
  await expect(receipt).toContainText(/Tax Invoice|Payment Receipt/);

  const payment = await db.payment.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, memberId: ids.partial.member }, orderBy: { createdAt: "desc" } });
  expect(payment.amount).toBe(1500);
  expect(payment.splitCashAmount).toBe(1000);
  expect(payment.splitUpiAmount).toBe(500);
  const g = await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { gstin: true } });
  if (g.gstin) {
    // Inclusive 18%: taxable 1271.19, CGST = SGST = 114.41 (rounding stays inside the paid amount).
    expect(payment.cgstAmount + payment.sgstAmount).toBeCloseTo(228.81, 1);
    expect(payment.cgstAmount).toBeCloseTo(payment.sgstAmount, 2);
    await expect(receipt).toContainText("CGST @ 9%");
    await expect(receipt).toContainText("999723");
  }
  const allocation = await db.paymentAllocation.findMany({ where: { paymentId: payment.id } });
  expect(allocation.reduce((s, a) => s + a.amount, 0)).toBe(1500);
  await page.goto(`/partially-paid?q=${encodeURIComponent(TAG)}`);
  await expect(page.getByRole("main").getByText(`${TAG} Partial`)).toBeVisible();
  await page.context().close();
});

test("4.2 pay link: UTR claim for partial dues, verify → settled; a second claim rejected", async ({ browser }) => {
  const link = `/p/${signPayToken(ids.partial.membership!)}`;
  const member = await (await browser.newContext({ baseURL: BASE })).newPage();
  await member.goto(link);
  await expect(member.getByText(/payment due/i).first()).toBeVisible();
  const utr = `9${String(randomInt(0, 99_999_999_999)).padStart(11, "0")}`;
  await member.locator('input[name="utr"]').fill(utr);
  await member.getByRole("button", { name: "Submit UTR" }).click();
  await expect(member.getByText(/front desk will verify/i)).toBeVisible();
  const claim = await db.paymentClaim.findUniqueOrThrow({ where: { gymId_utr: { gymId: MATRIX_GYM_ID, utr } } });
  expect(claim.status).toBe("PENDING");
  expect(claim.amount).toBe(1500);

  const staff = await signedIn(browser, STAFF.BRANCH_MANAGER);
  await staff.goto(`/payments/new?membershipId=${ids.partial.membership}&claim=${claim.id}`);
  await staff.getByRole("button", { name: /^confirm/i }).click();
  await staff.getByRole("alertdialog").getByRole("button", { name: "Yes, record" }).click();
  await staff.waitForURL(/\/receipts\/[0-9a-f-]{36}/);
  const verified = await db.paymentClaim.findUniqueOrThrow({ where: { id: claim.id } });
  expect(verified.status).toBe("VERIFIED");
  const paid = await db.payment.findUniqueOrThrow({ where: { id: verified.paymentId! }, include: { allocations: true } });
  expect(paid.referenceNumber).toBe(utr);
  expect(paid.allocations.reduce((s, a) => s + a.amount, 0)).toBe(1500);
  expect(await auditCount("PAYMENT_RECORDED", paid.id)).toBeGreaterThanOrEqual(1);

  await member.reload();
  await expect(member.getByText(/you.re all set/i)).toBeVisible();

  // A claim on the expiring (unpaid) member, rejected from /payments.
  const otherUtr = `8${String(randomInt(0, 99_999_999_999)).padStart(11, "0")}`;
  await member.goto(`/p/${signPayToken(ids.expiring.membership!)}`);
  await member.locator('input[name="utr"]').fill(otherUtr);
  await member.getByRole("button", { name: "Submit UTR" }).click();
  await expect(member.getByText(/front desk will verify/i)).toBeVisible();
  const other = await db.paymentClaim.findUniqueOrThrow({ where: { gymId_utr: { gymId: MATRIX_GYM_ID, utr: otherUtr } } });
  await staff.goto("/payments");
  const row = staff.getByRole("listitem").filter({ hasText: otherUtr });
  await row.getByRole("button", { name: "Reject" }).click();
  await expect.poll(async () => (await db.paymentClaim.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("REJECTED");
  expect(await auditCount("PAYMENT_CLAIM_REJECTED")).toBeGreaterThanOrEqual(1);
  await member.context().close();
  await staff.context().close();
});

test("4.2 renewal of a lapsed membership starts today; dues queues list the right members", async ({ browser }) => {
  const page = await signedIn(browser, STAFF.BRANCH_MANAGER);
  await page.goto(`/unpaid?q=${encodeURIComponent(TAG)}`);
  const unpaid = page.getByRole("main");
  await expect(unpaid.getByText(`${TAG} Expiring`)).toBeVisible();
  await expect(unpaid.getByText(`${TAG} Partial`)).toHaveCount(0); // settled by the claim
  await page.goto("/expiring-soon?take=100");
  await expect(page.getByRole("main").getByText(`${TAG} Expiring`)).toBeVisible();
  await expect(page.getByRole("main").getByText(`${TAG} Lapsed`)).toHaveCount(0);

  await page.goto(`/memberships/renew?memberId=${ids.lapsed.member}`);
  await page.locator("#planId").selectOption(planId);
  await page.locator("#amountPaid").fill("3000");
  await page.getByRole("button", { name: /confirm renewal/i }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Yes, renew" }).click();
  await page.waitForURL(/done=renewed/);
  const renewed = await db.membership.findFirstOrThrow({ where: { memberId: ids.lapsed.member }, orderBy: { createdAt: "desc" } });
  expect(renewed.id).not.toBe(ids.lapsed.membership);
  expect(renewed.startDate.getTime()).toBe(today.getTime()); // never back-dated to the old expiry
  await page.context().close();
});

test("4.2 discount cap from /settings: front desk over the cap refused, manager allowed", async ({ browser }) => {
  const manager = await signedIn(browser, STAFF.BRANCH_MANAGER);
  await manager.goto("/settings");
  const capForm = manager.locator("form", { has: manager.locator(`[name="${CAP_KEY}"]`) });
  await capForm.locator(`[name="${CAP_KEY}"]`).fill("10");
  await capForm.getByRole("button").last().click();
  await manager.getByRole("alertdialog").getByRole("button", { name: "Yes, save" }).click();
  await expect.poll(async () => (await db.setting.findUnique({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: CAP_KEY } } }))?.value).toBe("10");

  const desk = await signedIn(browser, STAFF.FRONT_DESK);
  const renew = async (page: Page, discount: string) => {
    await page.goto(`/memberships/renew?memberId=${ids.expiring.member}`);
    await page.locator("#planId").selectOption(planId);
    await page.locator('input[name="discount"]').fill(discount);
    await page.locator("#amountPaid").fill("0");
    await page.getByRole("button", { name: /confirm renewal/i }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes, renew" }).click();
  };
  const before = await db.membership.count({ where: { memberId: ids.expiring.member } });
  await renew(desk, "600"); // 20 % of 3000
  await expect(desk.getByRole("alert").filter({ hasText: /discount/i })).toBeVisible();
  expect(await db.membership.count({ where: { memberId: ids.expiring.member } })).toBe(before);

  const granted = await auditCount("DISCOUNT_GRANTED");
  await renew(manager, "600");
  await manager.waitForURL(/done=renewed/);
  expect(await db.membership.count({ where: { memberId: ids.expiring.member } })).toBe(before + 1);
  await expect.poll(() => auditCount("DISCOUNT_GRANTED")).toBe(granted + 1);
  await desk.context().close();
  await manager.context().close();
});

test("4.2 freeze shifts the end date; overlap refused; early unfreeze returns unused days", async ({ browser }) => {
  const page = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const original = await db.membership.findUniqueOrThrow({ where: { id: ids.freeze.membership! } });
  const key = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
  const freeze = async (from: number, to: number) => {
    await page.goto(`/members/${ids.freeze.member}`);
    await page.getByRole("button", { name: "Pause Membership" }).click();
    await page.locator("#freeze-start").fill(key(day(from)));
    await page.locator("#freeze-end").fill(key(day(to)));
    await page.locator("#freeze-reason").fill("Travel");
    await page.getByRole("button", { name: "Confirm Freeze" }).click();
  };
  await freeze(2, 7); // 6 days, inclusive
  await expect.poll(async () => (await db.membershipFreeze.count({ where: { membershipId: original.id, status: "ACTIVE" } }))).toBe(1);
  const frozen = await db.membership.findUniqueOrThrow({ where: { id: original.id } });
  expect(frozen.endDate.getTime()).toBe(istAddDays(original.endDate, 6).getTime());

  // While paused the card offers only "Resume"; a forged overlapping freeze is refused by the server.
  await page.goto(`/members/${ids.freeze.member}`);
  await expect(page.getByRole("button", { name: /unfreeze early/i })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause Membership" })).toHaveCount(0);
  const freezeAction = loadActions().find((a) => a.name === "freezeMembershipAction");
  if (!freezeAction) throw new Error("freezeMembershipAction not in the build");
  const overlap = await callAction(page.context().request, freezeAction, [null, form({ membershipId: original.id, memberId: ids.freeze.member, startDate: key(day(5)), endDate: key(day(9)), reason: "Overlap", idempotencyKey: `overlap-${RUN}` })], BASE);
  expect(overlap.body).toMatch(/already has an active freeze/i);
  expect(await db.membershipFreeze.count({ where: { membershipId: original.id } })).toBe(1);

  await page.goto(`/members/${ids.freeze.member}`);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /unfreeze early/i }).click();
  await expect.poll(() => auditCount("MEMBERSHIP_UNFROZEN")).toBeGreaterThanOrEqual(1);
  // Unfrozen before the window started: all six days come back off the end date.
  await expect.poll(async () => (await db.membership.findUniqueOrThrow({ where: { id: original.id } })).endDate.getTime()).toBe(original.endDate.getTime());
  await page.context().close();
});

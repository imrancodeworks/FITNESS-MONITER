import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { platformAdminLogin } from "./matrix-fixtures";
import { signId, signExpiring } from "../src/backend/signing";

// Run with:  TENANT_SCHEMAS=1 npx playwright test --project="Company schemas"
test.skip(process.env.TENANT_SCHEMAS !== "1", "needs TENANT_SCHEMAS=1");

const db = new PrismaClient();
const run = String(Date.now()).slice(-7);
const PASSWORD = "First-password-123";
const NEXT = "Chosen-password-456";

const companyOf = async (gymEmail: string) => (await db.companyLogin.findUniqueOrThrow({ where: { email: gymEmail } })).companySchema;
const rows = <T>(schema: string, sql: string) => db.$queryRawUnsafe<T[]>(sql.replaceAll("$s", `"${schema}"`));
const count = async (schema: string, table: string, where = "TRUE") => Number((await rows<{ n: bigint }>(schema, `SELECT count(*) AS n FROM $s."${table}" WHERE ${where}`))[0]!.n);

async function api(admin: Page, url: string, data: unknown) {
  const res = await admin.request.post(url, { data: data as object, headers: { Origin: new URL(admin.url()).origin } });
  return { status: res.status(), body: await res.json() };
}

async function signIn(browser: Browser, email: string, password: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForLoadState("networkidle");
  return page;
}

async function choosePassword(page: Page, current: string) {
  await expect(page).toHaveURL(/\/account\/password/);
  await page.locator('input[name="current"]').fill(current);
  await page.locator('input[name="next"]').fill(NEXT);
  await page.locator('input[name="confirm"]').fill(NEXT);
  await page.locator('input[name="confirm"]').press("Enter");
  await expect(page).not.toHaveURL(/\/account\/password/);
}

async function addMember(page: Page, name: string, phone: string) {
  await page.goto("/members/new");
  await page.fill('input[name="fullName"]', name);
  await page.fill('input[name="phoneNumber"]', phone);
  await page.locator('select[name="planId"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: "Register Member" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Yes, register" }).click();
}

test.afterAll(async () => { await db.$disconnect(); });

test("Super-Admin runs separate companies: limits, plans, suspension, public links, devices, jobs and chains", async ({ browser, page }) => {
  test.setTimeout(300_000);
  const admin = await (await browser.newContext()).newPage();
  await platformAdminLogin(admin, db);
  const before = await db.gym.count();

  const make = async (key: string, planTier: string) => {
    const email = `${key}-${run}@example.test`;
    const res = await api(admin, "/super-admin/api/gyms", { name: `Studio ${key} ${run}`, slug: `studio-${key}-${run}`, ownerName: `Owner ${key}`, ownerEmail: email, password: PASSWORD, planTier, status: "ACTIVE", endsOn: "2027-06-30" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { email, id: res.body.gym.id as string, slug: `studio-${key}-${run}`, name: `Studio ${key} ${run}`, schema: await companyOf(email) };
  };
  const a = await make("north", "ENTERPRISE");
  const b = await make("south", "ENTERPRISE");
  const c = await make("solo", "STARTER");
  expect(new Set([a.schema, b.schema, c.schema]).size).toBe(3);
  expect(await db.gym.count(), "no company row lands in the shared schema").toBe(before);
  expect((await api(admin, "/super-admin/api/gyms", { name: "Copy", slug: a.slug, ownerName: "Copy", ownerEmail: `copy-${run}@example.test`, password: PASSWORD, planTier: "STARTER", status: "ACTIVE", endsOn: "2027-06-30" })).status).toBeGreaterThanOrEqual(400);

  await admin.goto(`/super-admin/gyms?q=${run}`);
  for (const company of [a, b, c]) await expect(admin.locator("main").last()).toContainText(company.name);

  const owner = await signIn(browser, a.email, PASSWORD);
  await choosePassword(owner, PASSWORD);

  // Limits: set in Super-Admin, enforced in the company's own tables.
  expect((await api(admin, `/super-admin/api/gyms/${a.id}`, { action: "limits", maxActiveMembers: 2, maxStaffUsers: 5 })).status).toBe(200);
  for (const [n, phone] of [["One", "9811100001"], ["Two", "9811100002"]]) {
    await addMember(owner, `North ${n} ${run}`, phone!);
    await expect(owner.getByText("Member registered successfully.")).toBeVisible();
  }
  await addMember(owner, `North Three ${run}`, "9811100003");
  await expect(owner.getByText(/Plan limit reached/)).toBeVisible();
  expect((await api(admin, `/super-admin/api/gyms/${a.id}`, { action: "limits", maxActiveMembers: 3, maxStaffUsers: 5 })).status).toBe(200);
  await addMember(owner, `North Three ${run}`, "9811100003");
  await expect(owner.getByText("Member registered successfully.")).toBeVisible();
  await admin.goto(`/super-admin/gyms/${a.id}`);
  await expect(admin.locator("main").last()).toContainText(a.name);
  expect(await count(b.schema, "Member")).toBe(0);

  // Plan change, feature override and extension are recorded in the shared platform trail.
  expect((await api(admin, `/super-admin/api/gyms/${c.id}`, { action: "tier", planTier: "GROWTH_PRO" })).status).toBe(200);
  expect((await rows<{ t: string; m: number }>(c.schema, `SELECT "planTier"::text AS t, "maxActiveMembers" AS m FROM $s."Gym"`))[0]).toEqual({ t: "GROWTH_PRO", m: 150 });
  expect((await api(admin, `/super-admin/api/gyms/${c.id}`, { action: "override", featureKey: "micro_pos", enabled: true })).status).toBe(200);
  expect((await api(admin, `/super-admin/api/gyms/${c.id}`, { action: "extend", days: 30 })).status).toBe(200);
  expect(await db.platformAuditLog.count({ where: { targetGymId: c.id } })).toBeGreaterThanOrEqual(4);

  // Suspension locks the company out; reactivation lets it back.
  expect((await api(admin, `/super-admin/api/gyms/${a.id}`, { action: "suspend", reason: "Payment overdue" })).status).toBe(200);
  await owner.goto("/members");
  await expect(owner).toHaveURL(/subscription-paused/);
  expect((await api(admin, `/super-admin/api/gyms/${a.id}`, { action: "reactivate", reason: "Payment received" })).status).toBe(200);
  await owner.goto("/members");
  await expect(owner.locator("main").last()).toContainText(`North One ${run}`);

  // Forgotten password.
  const reset = await api(admin, `/super-admin/api/gyms/${b.id}`, { action: "reset-password", email: b.email });
  expect(reset.status, JSON.stringify(reset.body)).toBe(200);
  const southOwner = await signIn(browser, b.email, reset.body.result.tempPassword);
  await choosePassword(southOwner, reset.body.result.tempPassword);

  // Public rate card and enquiry form.
  await page.goto(`/join/${a.slug}`);
  await expect(page.locator("body")).toContainText(a.name);
  await page.locator("#name").fill(`Enquiry ${run}`);
  await page.locator("#phone").fill("9822200001");
  await page.locator('form button[type="submit"]').click();
  await expect.poll(() => count(a.schema, "Lead")).toBe(1);
  expect(await count(b.schema, "Lead")).toBe(0);

  // Signed pay link and member sign-in link.
  const [membership] = await rows<{ id: string; memberId: string }>(a.schema, `SELECT id, "memberId" FROM $s."Membership" ORDER BY "createdAt" LIMIT 1`);
  await page.goto(`/p/${signId("pay", membership!.id)}`);
  await expect(page.locator("body")).toContainText(a.name);
  await page.goto(`/m/auth/link?t=${encodeURIComponent(signExpiring("member-link", membership!.memberId, 600_000))}`);
  await expect(page).toHaveURL(/\/m$/);
  await expect(page.locator("body")).toContainText(a.name);

  // A door device posts a punch for its own company.
  await owner.goto("/attendance");
  const serial = `DEV${run}`;
  // The device module is off for a new company until it is switched on.
  await rows(a.schema, `UPDATE $s."Setting" SET value = 'true' WHERE "gymId" = '${a.id}' AND key = 'biometric_sync' RETURNING id`);
  await rows(a.schema, `INSERT INTO $s."Setting" (id, "gymId", key, value, "updatedAt") VALUES ('set-${run}', '${a.id}', 'biometric_sync', 'true', now()) ON CONFLICT DO NOTHING RETURNING id`);
  await rows(a.schema, `INSERT INTO $s."BiometricDevice" (id, "gymId", "serialNumber", "deviceName", "secretKey", "updatedAt") VALUES ('dev-${run}', '${a.id}', '${serial}', 'Front door', 'key-${run}-0123456789abcdef', now()) RETURNING id`);
  const punch = await page.request.post("/api/hardware/punch", { headers: { "x-device-serial": serial, authorization: `Bearer key-${run}-0123456789abcdef` }, data: { punches: [{ pin: "99999", timestamp: "2026-12-12 07:00:00" }] } });
  expect(punch.status(), await punch.text()).toBe(200);
  const refused = await page.request.post("/api/hardware/punch", { headers: { "x-device-serial": serial, authorization: "Bearer wrong" }, data: { punches: [] } });
  expect(refused.status()).toBe(403);

  // Scheduled jobs visit every company.
  for (const job of ["reminders", "access-sync"]) {
    const res = await page.request.get(`/api/cron/${job}`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    expect(res.status(), await res.text()).toBe(200);
  }

  // A chain: two companies join, their rows move into one set of tables, the third stays apart.
  const chain = await api(admin, "/super-admin/api/chains", { name: `Chain ${run}`, ownerEmail: a.email, maxBranches: 2 });
  expect(chain.status, JSON.stringify(chain.body)).toBe(201);
  const chainId = chain.body.chain.id as string;
  for (const gym of [a, b]) {
    const added = await api(admin, `/super-admin/api/chains/${chainId}`, { action: "add-branch", gymId: gym.id });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
  }
  const chainSchema = await companyOf(a.email);
  expect(await companyOf(b.email)).toBe(chainSchema);
  expect([a.schema, b.schema, c.schema]).not.toContain(chainSchema);
  expect(await count(chainSchema, "Gym")).toBe(2);
  expect(await count(chainSchema, "Member")).toBe(3);
  expect(await count(chainSchema, "Lead")).toBe(1);
  const third = await api(admin, `/super-admin/api/chains/${chainId}`, { action: "add-branch", gymId: c.id });
  expect(third.status, "branch limit of 2 holds").toBe(400);
  expect(await companyOf(c.email)).toBe(c.schema);
  expect((await api(admin, `/super-admin/api/chains/${chainId}`, { action: "set-owner", email: a.email })).status).toBe(200);

  const chainOwner = await signIn(browser, a.email, NEXT);
  await chainOwner.goto("/hq");
  await expect(chainOwner.locator("main").last()).toContainText(a.name);
  await expect(chainOwner.locator("main").last()).toContainText(b.name);
  await expect(chainOwner.locator("main").last()).not.toContainText(c.name);
  await admin.goto("/super-admin/chains");
  await expect(admin.locator("main").last()).toContainText(`Chain ${run}`);
  await admin.goto(`/super-admin/gyms?q=${run}`);
  for (const company of [a, b, c]) await expect(admin.locator("main").last().getByText(company.name, { exact: true }).first()).toBeVisible();
});

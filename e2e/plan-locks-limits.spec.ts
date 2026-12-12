import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { DEMO_E2E_ADMIN_EMAIL, DEMO_E2E_ADMIN_PASSWORD, DEMO_E2E_TOTP_SECRET } from "./demo-admin";
import { generateTotpCode } from "../src/backend/totp";

async function adminLogin(page: Page, db: PrismaClient) {
  const admin = await db.platformAdmin.findUniqueOrThrow({ where: { email: DEMO_E2E_ADMIN_EMAIL }, select: { id: true } });
  await page.goto("/super-admin/login");
  await page.fill('input[name="email"]', DEMO_E2E_ADMIN_EMAIL);
  await page.fill('input[name="password"]', DEMO_E2E_ADMIN_PASSWORD);
  let counter = Math.floor(Date.now() / 30_000);
  while (await db.rateLimit.findUnique({ where: { key: `platform:totp:used:${admin.id}:${counter}` } })) {
    await page.waitForTimeout(Math.max(250, (counter + 1) * 30_000 - Date.now() + 100));
    counter = Math.floor(Date.now() / 30_000);
  }
  const useCode = page.getByRole("button", { name: /authenticator app code/i });

  if (await useCode.isVisible().catch(() => false)) await useCode.click();

  await page.fill('input[name="code"]', generateTotpCode(DEMO_E2E_TOTP_SECRET, counter));
  await page.getByRole("button", { name: /Sign in with code|Sign in securely/ }).click();
  await page.waitForURL((url) => url.pathname === "/super-admin");
}

const dialog = (page: Page) => page.getByRole("alertdialog");

test("plan locks show a lock, limits are editable by Super-Admin, and confirmations offer OK / Cancel / Edit", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const db = new PrismaClient();
  const headers = { origin: baseURL!, "content-type": "application/json" };
  await adminLogin(page, db);
  await page.request.post("/super-admin/api/demo/reset", { headers, data: { confirm: true } });

  // ---- Starter: locked modules are listed with a lock and cannot be opened
  await page.request.post("/super-admin/api/demo/tier", { headers, data: { planTier: "STARTER" } });
  await page.request.post("/super-admin/api/demo/launch", { headers, data: { role: "BRANCH_MANAGER" } });
  await page.goto("/");
  await expect(page.getByRole("link", { name: /Retention Hub/ })).toContainText("Growth Pro");
  await expect(page.getByRole("link", { name: /Trainers & PT/ })).toContainText("Enterprise");
  for (const route of ["/retention", "/pos", "/reports/profit-loss", "/audit-log", "/trainers", "/cash-close"]) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/locked\?feature=/);
    await expect(page.getByRole("heading", { name: /is locked/ })).toBeVisible();
  }
  // Back button returns to the previous page
  await page.goto("/members");
  await page.goto("/retention");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/\/members$/);

  // ---- Super-Admin edits the member limit (OK / Cancel / Edit)
  const demo = await db.gym.findUniqueOrThrow({ where: { slug: "aimrix-demo" }, select: { id: true } });
  await page.goto(`/super-admin/gyms/${demo.id}`);
  await page.getByLabel("Active members", { exact: true }).fill("77");
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Edit" })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await db.gym.findUniqueOrThrow({ where: { id: demo.id }, select: { maxActiveMembers: true } })).maxActiveMembers).toBe(50);
  await page.getByRole("button", { name: "Save limits" }).click();
  await dialog(page).getByRole("button", { name: "Edit" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Save limits" }).click();
  await dialog(page).getByRole("button", { name: "OK", exact: true }).click();
  await expect.poll(async () => (await db.gym.findUniqueOrThrow({ where: { id: demo.id }, select: { maxActiveMembers: true } })).maxActiveMembers).toBe(77);
  expect(await db.platformAuditLog.count({ where: { targetGymId: demo.id, action: "PLATFORM_GYM_LIMITS_CHANGED" } })).toBeGreaterThan(0);

  // ---- Member registration: confirm dialog, Edit, then OK -> completion banner
  await page.request.post("/super-admin/api/demo/launch", { headers, data: { role: "BRANCH_MANAGER" } });
  await page.goto("/members/new");
  const phone = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
  await page.fill('input[name="fullName"]', "Confirm Flow Member");
  await page.fill('input[name="phoneNumber"]', phone);
  await page.locator('select[name="planId"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: "Register Member" }).click();
  await expect(dialog(page).getByText("Confirm Flow Member")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Edit" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Register Member" }).click();
  await dialog(page).getByRole("button", { name: "Yes, register" }).click();
  await expect(page).toHaveURL(/\/members\/[^/]+\?done=created$/);
  await expect(page.getByText("Member registered successfully.")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Member registered successfully.")).toHaveCount(0);

  // ---- Strict member limit: at the limit, registration is refused with an upgrade message
  const used = await db.member.count({ where: { gymId: demo.id, isArchived: false } });
  await db.gym.update({ where: { id: demo.id }, data: { maxActiveMembers: used } });
  await page.goto("/members/new");
  await page.fill('input[name="fullName"]', "Over Limit Member");
  await page.fill('input[name="phoneNumber"]', `8${Math.floor(100000000 + Math.random() * 899999999)}`);
  await page.locator('select[name="planId"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: "Register Member" }).click();
  await dialog(page).getByRole("button", { name: "Yes, register" }).click();
  await expect(page.getByText(/Plan limit reached/)).toBeVisible();
  expect(await db.member.count({ where: { gymId: demo.id, fullName: "Over Limit Member" } })).toBe(0);

  await db.gym.update({ where: { id: demo.id }, data: { maxActiveMembers: 500 } });
  await db.$disconnect();
});

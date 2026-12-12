import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { DEMO_E2E_ADMIN_EMAIL, DEMO_E2E_ADMIN_PASSWORD, DEMO_E2E_TOTP_SECRET } from "./demo-admin";
import { generateTotpCode } from "../src/backend/totp";

test("platform provisions, upgrades, suspends and reactivates a Starter tenant", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  const db = new PrismaClient();
  let gymId: string | undefined;
  let managerContext: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  const suffix = `${Date.now()}-${testInfo.project.name.toLowerCase().replace(/\W+/g, "-")}`;
  const slug = `s5-control-${suffix}`;
  const managerEmail = `${slug}@example.invalid`;
  try {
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

    await page.goto("/super-admin/gyms");
    await page.getByText("＋ Create a gym and manager").click();
    await page.getByRole("textbox", { name: "Gym name", exact: true }).fill(`Step 5 Lifecycle ${suffix}`);
    await page.getByRole("textbox", { name: "Slug", exact: true }).fill(slug);
    await page.getByLabel("Manager name").fill("Lifecycle Manager");
    await page.getByLabel("Manager email").fill(managerEmail);
    await page.getByLabel("Initial manager password").fill("Step5-temporary-password-2026");
    const createForm = page.locator("details form");
    await createForm.locator('select[name="planTier"]').selectOption("STARTER");
    await createForm.locator('select[name="status"]').selectOption("ACTIVE");
    await page.getByLabel("Expiry date (IST)").fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
    await page.getByRole("button", { name: "Create gym" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "OK" }).click();
    await page.waitForURL(/\/super-admin\/gyms\//);
    const detailPath = new URL(page.url()).pathname;
    // With TENANT_SCHEMAS the new gym lives in its own schema, named by the manager's login.
    const company = process.env.TENANT_SCHEMAS === "1" ? (await db.companyLogin.findUniqueOrThrow({ where: { email: managerEmail } })).companySchema : "public";
    const [gym] = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "${company}"."Gym" WHERE slug = $1`, slug);
    if (!gym) throw new Error("The new gym was not found.");
    gymId = gym.id;

    managerContext = await browser.newContext({ viewport: testInfo.project.use.viewport as { width: number; height: number } });
    const managerPage = await managerContext.newPage();
    managerPage.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    managerPage.on("pageerror", (error) => errors.push(error.message));
    await managerPage.goto("/login");
    await managerPage.fill('input[name="email"]', managerEmail);
    await managerPage.fill('input[name="password"]', "Step5-temporary-password-2026");
    await managerPage.locator('button[type="submit"]').click();
    await managerPage.waitForURL(/\/account\/password/);
    await managerPage.fill('input[name="current"]', "Step5-temporary-password-2026");
    await managerPage.fill('input[name="next"]', "Step5-manager-new-password-2026");
    await managerPage.fill('input[name="confirm"]', "Step5-manager-new-password-2026");
    await managerPage.getByRole("button", { name: "Save password" }).click();
    await managerPage.waitForURL((url) => url.pathname === "/");
    await managerPage.goto("/settings");
    await expect(managerPage.getByText("Locked — Upgrade to Growth Pro").first()).toBeVisible();
    await expect(managerPage.getByText("Locked — Upgrade to Enterprise").first()).toBeVisible();
    let dimensions = await managerPage.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);

    await page.goto(detailPath);
    await page.getByLabel("New plan").selectOption("GROWTH_PRO");
    await page.getByRole("button", { name: "Update tier" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.getByText("GROWTH PRO", { exact: true }).first()).toBeVisible();
    await managerPage.goto("/settings");
    await expect(managerPage.getByText("Locked — Upgrade to Growth Pro")).toHaveCount(0);
    await expect(managerPage.getByText("Locked — Upgrade to Enterprise").first()).toBeVisible();

    await page.getByLabel("Required reason").fill("Step 5 lifecycle suspension verification");
    await page.getByRole("button", { name: "Suspend" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.getByText("SUSPENDED", { exact: true }).first()).toBeVisible();
    await managerContext.clearCookies();
    await managerPage.goto("/login");
    await managerPage.fill('input[name="email"]', managerEmail);
    await managerPage.fill('input[name="password"]', "Step5-manager-new-password-2026");
    await managerPage.locator('button[type="submit"]').click();
    await managerPage.waitForURL((url) => url.pathname === "/subscription-paused");
    dimensions = await managerPage.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);

    await page.goto(detailPath);
    await page.getByLabel("Required reason").fill("Step 5 lifecycle reactivation verification");
    await page.getByRole("button", { name: "Reactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.getByText("ACTIVE", { exact: true }).first()).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await managerContext?.close();
    // Tenant provisioning writes an immutable AuditLog row. The suite is run
    // on disposable fitness_e2e so dropping that database provides full cleanup.
    if (gymId) console.log(`Step 5 lifecycle fixture ${gymId} remains isolated in fitness_e2e.`);
    await db.$disconnect();
  }
});

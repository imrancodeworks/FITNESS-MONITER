import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { DEMO_E2E_ADMIN_EMAIL, DEMO_E2E_ADMIN_PASSWORD, DEMO_E2E_TOTP_SECRET } from "./demo-admin";
import { generateTotpCode } from "../src/backend/totp";

test("platform admin resets, previews a tier, launches demo manager, and exits safely", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));

  const db = new PrismaClient();
  const admin = await db.platformAdmin.findUniqueOrThrow({ where: { email: DEMO_E2E_ADMIN_EMAIL }, select: { id: true } });
  await page.goto("/super-admin/login");
  await page.fill('input[name="email"]', DEMO_E2E_ADMIN_EMAIL);
  await page.fill('input[name="password"]', DEMO_E2E_ADMIN_PASSWORD);
  // TOTP replay protection is shared by all browser projects. Pick the next
  // unused counter so the desktop and mobile runs cannot collide.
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
  await page.goto("/super-admin/demo");
  await expect(page.getByRole("heading", { name: "Demo Mode Control Center" })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Reset Demo Data" }).click();
  await expect(page.getByText("Verified demo tenant")).toBeVisible();
  await page.getByLabel("Demo tier").selectOption("GROWTH_PRO");
  await page.getByRole("button", { name: "Switch tier" }).click();
  await expect(page.getByText("GROWTH PRO · ACTIVE")).toBeVisible();
  await page.getByRole("button", { name: "Launch as Branch Manager" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  const banner = page.getByText("DEMO SANDBOX · Tier: GROWTH PRO");
  await expect(banner).toBeVisible();
  await expect(page.getByRole("button", { name: "Exit Demo" })).toBeVisible();
  expect(await page.locator(".demo-sandbox-ribbon").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(255, 195, 0)");
  const metrics = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(metrics.scroll).toBeLessThanOrEqual(metrics.client);
  expect(errors).toEqual([]);
  await page.getByRole("button", { name: "Exit Demo" }).click();
  await page.waitForURL((url) => url.pathname === "/super-admin/demo");
  await expect(page.getByRole("heading", { name: "Demo Mode Control Center" })).toBeVisible();
  await db.$disconnect();
});

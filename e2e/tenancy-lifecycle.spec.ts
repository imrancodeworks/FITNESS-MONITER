import { expect, test, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";
import { callAction, form, loadActions } from "./server-actions";
import { MatrixGym, MATRIX_GYM_ID, openNav, staffLogin, STAFF } from "./matrix-fixtures";

/**
 * TEN-02 first-login password change, TEN-03 subscription lifecycle screens and
 * TEN-04 opt-in modules / Super-Admin overrides, through the real UI and HTTP.
 * The matrix gym's plan, subscription dates, switches and overrides are restored afterwards.
 */

test.describe.configure({ mode: "serial" });
const gym = new MatrixGym();
const DAY = 86_400_000;
test.beforeAll(async () => { await gym.capture(); });
test.afterAll(async () => { await gym.restore(); });

async function leadCount(name: string) { return gym.db.lead.count({ where: { gymId: MATRIX_GYM_ID, name } }); }
async function forgeCreateLead(page: Page, baseURL: string, name: string) {
  const action = loadActions().find((a) => a.name === "createLead")!;
  return callAction(page.request, action, [{}, form({ name, phone: "9000066001", source: "WALK_IN" })], baseURL);
}

test.describe("TEN-02 mandatory first-login password change", () => {
  const email = "tenancy.first-login@aimrix.test";
  const temporary = "Temporary-pass-2026";

  test.beforeAll(async () => {
    const password = await bcrypt.hash(temporary, 10);
    await gym.db.user.upsert({
      where: { email },
      create: { gymId: MATRIX_GYM_ID, email, name: "Tenancy First Login", role: "BRANCH_MANAGER", password, mustChangePassword: true },
      update: { gymId: MATRIX_GYM_ID, role: "BRANCH_MANAGER", password, mustChangePassword: true, isActive: true },
    });
    await gym.db.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
  });
  test.afterAll(async () => { await gym.db.user.update({ where: { email }, data: { isActive: false } }); });

  test("a new manager is held on /account/password until the temporary password is replaced", async ({ page, baseURL }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(temporary);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL((url) => url.pathname === "/account/password");
    await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();

    for (const path of ["/members", "/settings", "/retention", "/reports/profit-loss"]) {
      await page.goto(path);
      await expect(page, `${path} is held`).toHaveURL((url) => url.pathname === "/account/password");
    }
    const exportResponse = await page.request.get("/api/export/members", { failOnStatusCode: false });
    expect(exportResponse.status(), "routes refuse a temporary-password session").toBe(403);
    const probe = `First-login probe ${Date.now()}`;
    await forgeCreateLead(page, baseURL!, probe);
    expect(await leadCount(probe), "server actions refuse a temporary-password session").toBe(0);

    const before = await gym.db.user.findUniqueOrThrow({ where: { email }, select: { sessionVersion: true } });
    await page.getByLabel("Current (or temporary) password").fill(temporary);
    await page.getByLabel("New password", { exact: true }).fill("Chosen-pass-2026!");
    await page.getByLabel("Confirm new password").fill("Chosen-pass-2026!");
    await page.getByRole("button", { name: "Save password" }).click();
    await page.waitForURL((url) => url.pathname === "/");
    const after = await gym.db.user.findUniqueOrThrow({ where: { email }, select: { sessionVersion: true, mustChangePassword: true } });
    expect(after.mustChangePassword).toBe(false);
    expect(after.sessionVersion).toBe(before.sessionVersion + 1);
    await page.goto("/members");
    await expect(page).toHaveURL((url) => url.pathname === "/members");
  });
});

test.describe("TEN-03 subscription lifecycle in the product", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await gym.setTier("ENTERPRISE");
    await gym.setSubscription({ subscriptionStatus: "ACTIVE", subscriptionStartsAt: new Date(Date.now() - 30 * DAY), subscriptionEndsAt: new Date(Date.now() + 300 * DAY), graceEndsAt: new Date(Date.now() + 305 * DAY) });
    await staffLogin(page, STAFF.BRANCH_MANAGER);
  });
  test.afterAll(async () => { await page.close(); });

  test("ACTIVE: no banner, full access, and viewing members never triggers an export", async () => {
    const exports = () => gym.db.auditLog.count({ where: { gymId: MATRIX_GYM_ID, action: "MEMBERS_EXPORTED" } });
    const before = await exports();
    await page.goto("/members");
    await page.waitForLoadState("networkidle");
    expect(await exports(), "prefetch must not run the CSV export").toBe(before);
    await page.goto("/");
    await expect(page.getByText(/grace days? remaining/)).toHaveCount(0);
    await page.goto("/retention");
    await expect(page).toHaveURL((url) => url.pathname === "/retention");
  });

  test("GRACE: full access with a renew banner counting IST days left", async () => {
    await gym.setSubscription({ subscriptionStatus: "GRACE", subscriptionEndsAt: new Date(Date.now() - 2 * DAY), graceEndsAt: new Date(Date.now() + 3 * DAY) });
    await page.goto("/");
    const banner = page.getByRole("status").filter({ hasText: "Renewal needed." });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/\b3 grace days remaining/);
    await page.goto("/retention");
    await expect(page).toHaveURL((url) => url.pathname === "/retention");
  });

  test("SUSPENDED: pages go to /subscription-paused, routes and actions answer SUBSCRIPTION_SUSPENDED", async ({ baseURL }) => {
    await gym.setSubscription({ subscriptionStatus: "SUSPENDED" });
    // Several visits in a row: landing on the paused page must not sign the manager out.
    for (const path of ["/", "/members", "/settings", "/retention"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expect(page, `${path} paused`).toHaveURL((url) => url.pathname === "/subscription-paused");
    }
    await expect(page.getByRole("heading", { name: "This gym account is temporarily unavailable" })).toBeVisible();
    await expect(page.getByText(/Support:|contact your gym owner or platform administrator/).first()).toBeVisible();
    const exportResponse = await page.request.get("/api/export/members", { failOnStatusCode: false });
    expect(exportResponse.status()).toBe(403);
    expect(await exportResponse.json()).toMatchObject({ error: "SUBSCRIPTION_SUSPENDED" });
    const probe = `Suspended probe ${Date.now()}`;
    await forgeCreateLead(page, baseURL!, probe);
    expect(await leadCount(probe), "actions refuse while suspended").toBe(0);
  });

  test("past the grace end (sweep not yet run) and a future start date are suspended too", async () => {
    await gym.setSubscription({ subscriptionStatus: "ACTIVE", subscriptionEndsAt: new Date(Date.now() - 10 * DAY), graceEndsAt: new Date(Date.now() - 5 * DAY) });
    await page.goto("/members");
    await expect(page).toHaveURL((url) => url.pathname === "/subscription-paused");
    await gym.setSubscription({ subscriptionStatus: "ACTIVE", subscriptionStartsAt: new Date(Date.now() + 2 * DAY), subscriptionEndsAt: new Date(Date.now() + 300 * DAY), graceEndsAt: new Date(Date.now() + 305 * DAY) });
    await page.goto("/members");
    await expect(page).toHaveURL((url) => url.pathname === "/subscription-paused");
  });
});

test.describe("TEN-04 opt-in modules and per-gym overrides", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await gym.setSubscription({ subscriptionStatus: "ACTIVE", subscriptionStartsAt: new Date(Date.now() - 30 * DAY), subscriptionEndsAt: new Date(Date.now() + 300 * DAY), graceEndsAt: new Date(Date.now() + 305 * DAY) });
    await staffLogin(page, STAFF.BRANCH_MANAGER);
  });
  test.afterAll(async () => { await page.close(); });

  const nav = () => page.getByRole("navigation", { name: "Main navigation" });
  const navLink = (name: string) => nav().getByRole("link", { name: new RegExp(`^${name}`) });

  test("Growth Pro: an entitled opt-in module stays out of the menu and blocked until switched on", async () => {
    await gym.setTier("GROWTH_PRO");
    await gym.setModule("micro_pos", false);
    await gym.setModule("instagram_roi", false);
    await page.goto("/members");
    await openNav(page);
    await expect(navLink("Counter POS"), "switched-off module is hidden, not shown as locked").toHaveCount(0);
    await expect(navLink("Instagram ROI")).toHaveCount(0);
    await expect(navLink("Retention Hub")).toHaveAttribute("href", "/retention");
    await page.goto("/pos");
    await expect(page).toHaveURL((url) => url.pathname === "/locked" && url.searchParams.get("feature") === "micro_pos");

    await gym.setModule("micro_pos", true);
    await page.goto("/members");
    await openNav(page);
    await expect(navLink("Counter POS")).toHaveAttribute("href", "/pos");
    await page.goto("/pos");
    await expect(page).toHaveURL((url) => url.pathname === "/pos");
  });

  test("Super-Admin overrides: Starter + Retention Radar opens it; Growth Pro − Profit & Loss locks it", async () => {
    await gym.setTier("STARTER");
    await gym.setOverrides({ retention_radar: true });
    await page.goto("/members");
    await openNav(page);
    await expect(navLink("Retention Hub")).toHaveAttribute("href", "/retention");
    await expect(navLink("Shift Cash Close")).toHaveAttribute("href", "/locked?feature=cash_drawer_close");
    await page.goto("/retention");
    await expect(page).toHaveURL((url) => url.pathname === "/retention");

    await gym.setTier("GROWTH_PRO");
    await gym.setOverrides({ profit_loss_erp: false });
    await page.goto("/reports/profit-loss");
    await expect(page).toHaveURL((url) => url.pathname === "/locked" && url.searchParams.get("feature") === "profit_loss_erp");
    await gym.setOverrides({});
    await page.goto("/reports/profit-loss");
    await expect(page).toHaveURL((url) => url.pathname === "/reports/profit-loss");
  });
});

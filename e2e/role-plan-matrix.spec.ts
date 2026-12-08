import { expect, test, type Page } from "@playwright/test";
import type { PlanTier } from "@prisma/client";
import { MATRIX_GYM_ID, MatrixGym, memberLink, NAV, openNav, PLAN_UNLOCKS, platformAdminLogin, STAFF, staffLogin, TIER_LABEL, TIERS, UPGRADE_TO, type StaffRole } from "./matrix-fixtures";

/**
 * Role × plan regression matrix: SUPER_ADMIN, CHAIN_OWNER, BRANCH_MANAGER,
 * FRONT_DESK, TRAINER and MEMBER, each on STARTER, GROWTH_PRO and ENTERPRISE.
 *
 * Every case asserts both directions: what the role/plan must see and open, and
 * what it must not. Expectations come from the independent oracle in
 * matrix-fixtures.ts, never from the app's own plan catalogue.
 */

test.describe.configure({ mode: "serial" });

const gym = new MatrixGym();
test.beforeAll(async () => { await gym.capture(); });
test.afterAll(async () => { await gym.restore(); });

const homeFor: Record<StaffRole, string> = { CHAIN_OWNER: "/hq", BRANCH_MANAGER: "/", FRONT_DESK: "/", TRAINER: "/trainer-portal" };

async function expectSidebar(page: Page, role: StaffRole, tier: PlanTier) {
  await page.goto("/members");
  await openNav(page);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  for (const item of NAV) {
    const link = nav.getByRole("link", { name: new RegExp(`^${item.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
    const roleSees = item.roles === "all" || item.roles.includes(role);
    if (!roleSees) {
      await expect(link, `${role} must not see "${item.name}"`).toHaveCount(0);
      continue;
    }
    if (item.feature && !PLAN_UNLOCKS[tier].includes(item.feature)) {
      // Locked: still listed, points to the upgrade page and names the plan to buy.
      await expect(link, `"${item.name}" is locked on ${tier}`).toHaveAttribute("href", `/locked?feature=${item.feature}`);
      await expect(link).toContainText(TIER_LABEL[UPGRADE_TO[item.feature]]);
    } else {
      await expect(link, `"${item.name}" is open for ${role} on ${tier}`).toHaveAttribute("href", item.href);
    }
  }
}

async function expectPath(page: Page, path: string, expected: string | RegExp) {
  await page.goto(path);
  await expect(page, `${path} → ${expected}`).toHaveURL((url) => (typeof expected === "string" ? url.pathname === expected : expected.test(url.pathname + url.search)));
}

for (const role of ["CHAIN_OWNER", "BRANCH_MANAGER", "FRONT_DESK"] as const) {
  test.describe(`${role}`, () => {
    let page: Page;
    test.beforeAll(async ({ browser }) => {
      page = await browser.newPage();
      await gym.setTier("ENTERPRISE");
      await staffLogin(page, STAFF[role]);
      await expect(page).toHaveURL((url) => url.pathname === homeFor[role]);
    });
    test.afterAll(async () => { await page.close(); });

    for (const tier of TIERS) {
      test(`${role} on ${tier}: sidebar, locks and deep links`, async () => {
        await gym.setTier(tier);
        await expectSidebar(page, role, tier);

        // Plan gate: a locked module redirects to the upgrade page even by direct URL.
        await expectPath(page, "/retention", PLAN_UNLOCKS[tier].includes("retention_radar") ? "/retention" : /^\/locked\?feature=retention_radar/);
        if (role !== "FRONT_DESK") {
          await expectPath(page, "/reports/profit-loss", PLAN_UNLOCKS[tier].includes("profit_loss_erp") ? "/reports/profit-loss" : /^\/locked\?feature=profit_loss_erp/);
        }

        // Role gate: capabilities the role lacks send it home, on every plan.
        if (role === "FRONT_DESK") {
          for (const path of ["/settings", "/staff", "/reports", "/members/import"]) await expectPath(page, path, "/");
        } else {
          await expectPath(page, "/settings", "/settings");
          await expectPath(page, "/staff", "/staff");
        }
        if (role === "CHAIN_OWNER") {
          await expectPath(page, "/hq", tier === "ENTERPRISE" ? "/hq" : /^\/locked\?feature=multi_branch_hq/);
        } else {
          // Feature check runs first: off-plan → upgrade page; on Enterprise → no hq.view → home.
          await expectPath(page, "/hq", tier === "ENTERPRISE" ? "/" : /^\/locked\?feature=multi_branch_hq/);
        }

        // Nobody with a gym login reaches the platform control plane.
        await expectPath(page, "/super-admin", /^\/super-admin\/login/);
      });
    }
  });
}

test.describe("TRAINER", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await gym.setTier("ENTERPRISE");
    await staffLogin(page, STAFF.TRAINER);
    await expect(page).toHaveURL((url) => url.pathname === "/trainer-portal");
  });
  test.afterAll(async () => { await page.close(); });

  for (const tier of TIERS) {
    test(`TRAINER on ${tier}: own portal only`, async () => {
      await gym.setTier(tier);
      await expectPath(page, "/trainer-portal", "/trainer-portal");
      await expect(page.getByRole("main")).toBeVisible();
      for (const path of ["/", "/members", "/payments", "/settings", "/staff", "/reports"]) await expectPath(page, path, "/trainer-portal");
      await expectPath(page, "/super-admin", /^\/super-admin\/login/);
    });
  }
});

test.describe("MEMBER", () => {
  for (const tier of TIERS) {
    test(`MEMBER on ${tier}: member app only on plans that include it`, async ({ page }) => {
      await gym.setTier(tier);
      const memberId = await gym.anyActiveMemberId();
      const response = await page.goto(memberLink(memberId));
      if (tier === "ENTERPRISE") {
        await expect(page).toHaveURL((url) => url.pathname === "/m");
        await expect(page.getByRole("main")).toBeVisible();
      } else {
        expect(response?.status(), "member portal refused off-plan").toBe(403);
        await expect(page.getByText("Member portal is not enabled for your gym.")).toBeVisible();
      }
      // A member session is never a staff session.
      await expectPath(page, "/members", /^\/(login|logout)/);
    });
  }
});

test.describe("SUPER_ADMIN", () => {
  test("platform admin sees every plan and the gym's current plan, for each tier", async ({ page }) => {
    await platformAdminLogin(page, gym.db);
    await page.goto("/super-admin/plans");
    for (const tier of TIERS) await expect(page.getByRole("heading", { name: new RegExp(TIER_LABEL[tier]) }).first()).toBeVisible();
    for (const tier of TIERS) {
      await gym.setTier(tier);
      await page.goto(`/super-admin/gyms/${MATRIX_GYM_ID}`);
      await expect(page.getByRole("main")).toContainText(TIER_LABEL[tier]);
    }
    // The platform session is not a gym session.
    await expectPath(page, "/members", /^\/(login|logout)/);
  });
});

import { expect, type Page } from "@playwright/test";

/** Demo accounts from prisma/seed.js (password "password123"). */
export const USERS = {
  /** CHAIN_OWNER → lands on /hq */
  chainOwner: "admin@fitnessmonitoring.com",
  /** BRANCH_MANAGER of the default branch → lands on / */
  branchManager: "manager.kny@aimrix.demo",
} as const;

export const DEMO_PASSWORD = "password123";

/** The sidebar collapses into a drawer below Tailwind's `lg` breakpoint (1024px). */
export function usesMobileNav(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 1024;
}

export async function login(page: Page, email: string, expectedPath: string): Promise<void> {
  await page.goto("/login");
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', DEMO_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => url.pathname === expectedPath);
  expect(new URL(page.url()).pathname).toBe(expectedPath);
}

/** Opens the navigation drawer on small screens (no-op on desktop, where the rail is always visible). */
export async function openNav(page: Page): Promise<void> {
  if (usesMobileNav(page)) await page.getByRole("button", { name: "Open navigation" }).click();
}

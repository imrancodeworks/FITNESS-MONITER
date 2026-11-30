import { test, expect } from '@playwright/test';
import { USERS, login, openNav, usesMobileNav } from './helpers';

test.describe('Authentication and Navigation', () => {
  test('Unauthenticated user is redirected to login', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/.*\/login/);
  });

  test('Invalid login shows error', async ({ page }, testInfo) => {
    await page.goto('/login');
    // One address per project: repeated failures on one account trigger the lockout.
    const email = `wrong-${testInfo.project.name.toLowerCase().replace(/\W+/g, '-')}@example.com`;
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="password"]', 'wrongpassword');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/.*error=InvalidCredentials/);
  });

  test('Chain owner lands on the HQ dashboard', async ({ page }) => {
    await login(page, USERS.chainOwner, '/hq');
  });

  test('Branch staff login lands on / and logout works', async ({ page }) => {
    await login(page, USERS.branchManager, '/');

    await openNav(page);
    // Scope to the active navigation surface so a hidden/inert rail cannot make
    // the logout action ambiguous in mobile accessibility queries.
    const logout = usesMobileNav(page)
      ? page.getByRole('dialog', { name: 'Navigation' }).getByRole('button', { name: 'Logout' })
      : page.getByRole('complementary').getByRole('button', { name: 'Logout' });
    await logout.click();
    await expect(page).toHaveURL(/.*\/login/);

    // The session is really gone: protected pages redirect to sign-in again.
    await page.goto('/payments');
    await expect(page).toHaveURL(/.*\/login/);
  });

  test('Navigation drawer opens and closes on small screens', async ({ page }) => {
    await login(page, USERS.branchManager, '/');

    if (usesMobileNav(page)) {
      await openNav(page);
      const drawer = page.getByRole('dialog', { name: 'Navigation' });
      await expect(drawer.getByRole('link', { name: 'All Members' })).toBeVisible();
      await drawer.getByRole('button', { name: 'Close navigation' }).click();
      await expect(drawer.getByRole('link', { name: 'All Members' })).not.toBeInViewport();
    } else {
      // Desktop: the navigation rail is permanently visible.
      await expect(page.getByRole('link', { name: 'All Members' }).filter({ visible: true })).toBeVisible();
    }
  });
});

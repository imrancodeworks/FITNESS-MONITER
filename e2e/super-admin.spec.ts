import { test, expect } from '@playwright/test';

test('super-admin login renders without browser errors or horizontal overflow', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/super-admin/login');
  await expect(page.getByRole('heading', { name: /sign in securely/i })).toBeVisible();
  await expect(page.getByLabel(/email/i)).toBeVisible();
  await expect(page.getByLabel(/password/i)).toBeVisible();
  // Passkey-first screen: the code field appears after choosing the authenticator-app path.
  const useCode = page.getByRole('button', { name: /authenticator app code/i });
  if (await useCode.isVisible().catch(() => false)) await useCode.click();
  await expect(page.getByLabel(/authenticator|verification code|totp/i)).toBeVisible();
  await page.waitForLoadState('networkidle');
  const metrics = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
  expect(metrics.width).toBeLessThanOrEqual(metrics.viewport);
  expect(errors).toEqual([]);
});

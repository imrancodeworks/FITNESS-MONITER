import { test, expect } from '@playwright/test';
import { Prisma, PrismaClient } from '@prisma/client';
import { USERS, login } from './helpers';

test('paused and Starter billing pages render cleanly at the current viewport', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/subscription-paused');
  await expect(page.getByRole('heading', { name: /gym account is temporarily unavailable/i })).toBeVisible();
  let size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(size.scroll).toBeLessThanOrEqual(size.client);

  const db = new PrismaClient();
  const manager = await db.user.findUniqueOrThrow({ where: { email: USERS.branchManager }, select: { gymId: true } });
  const prior = await db.gym.findUniqueOrThrow({ where: { id: manager.gymId }, select: { planTier: true, maxActiveMembers: true, maxStaffUsers: true, featureOverridesJson: true } });
  try {
    // The auth matrix intentionally runs across ten viewport projects. Clear its
    // shared per-IP login window so this separate billing smoke remains isolated.
    await db.rateLimit.deleteMany({ where: { key: { startsWith: "login:ip:" } } });
    await db.gym.update({ where: { id: manager.gymId }, data: { planTier: 'STARTER', maxActiveMembers: 250, maxStaffUsers: 3, featureOverridesJson: {} } });
    await login(page, USERS.branchManager, '/');
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText('Locked — Upgrade to Growth Pro').first()).toBeVisible();
    await expect(page.getByText('Locked — Upgrade to Enterprise').first()).toBeVisible();
    size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(size.scroll).toBeLessThanOrEqual(size.client);
    expect(errors).toEqual([]);
  } finally {
    await db.gym.update({ where: { id: manager.gymId }, data: { ...prior, featureOverridesJson: prior.featureOverridesJson as Prisma.InputJsonValue } });
    await db.$disconnect();
  }
});

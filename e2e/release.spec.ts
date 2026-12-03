import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { USERS, login } from './helpers';
import { PrismaClient } from '@prisma/client';

test.describe('Release Verification', () => {
  test('Task 5: Diet plan and onboarding work from a member profile', async ({ page }) => {
    const db = new PrismaClient();
    const manager = await db.user.findUniqueOrThrow({ where: { email: USERS.branchManager } });
    const gym = await db.gym.findUniqueOrThrow({ where: { id: manager.gymId } });
    const member = await db.member.findFirstOrThrow({ where: { gymId: gym.id, isArchived: false } });
    const priorDiet = await db.setting.findUnique({ where: { gymId_key: { gymId: gym.id, key: 'diet_plans' } } });
    const priorOnboarding = await db.setting.findUnique({ where: { gymId_key: { gymId: gym.id, key: 'beginner_onboarding' } } });
    const milestone = await db.onboardingMilestone.upsert({ where: { memberId_dayNumber: { memberId: member.id, dayNumber: 1 } }, create: { gymId: gym.id, memberId: member.id, dayNumber: 1, title: 'Orientation', description: 'Orientation and baseline check', dueDate: new Date(), status: 'PENDING' }, update: { status: 'PENDING', dueDate: new Date() } });
    try {
      await db.setting.upsert({ where: { gymId_key: { gymId: gym.id, key: 'diet_plans' } }, create: { gymId: gym.id, key: 'diet_plans', value: 'true' }, update: { value: 'true' } });
      await db.setting.upsert({ where: { gymId_key: { gymId: gym.id, key: 'beginner_onboarding' } }, create: { gymId: gym.id, key: 'beginner_onboarding', value: 'true' }, update: { value: 'true' } });
      await login(page, USERS.branchManager, '/');
      await page.goto(`/members/${member.id}`);
      await expect(page.getByText('Diet plan · manual builder')).toBeVisible();
      await expect(page.getByText('First 30 days')).toBeVisible();
      await page.getByRole('button', { name: 'Save plan' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Diet plan saved.' })).toBeVisible();
      await page.getByRole('button', { name: 'Complete' }).first().click();
      await expect(page.getByText(/COMPLETED/)).toBeVisible();
    } finally {
      if (priorDiet) await db.setting.update({ where: { id: priorDiet.id }, data: { value: priorDiet.value } }); else await db.setting.deleteMany({ where: { gymId: gym.id, key: 'diet_plans' } });
      if (priorOnboarding) await db.setting.update({ where: { id: priorOnboarding.id }, data: { value: priorOnboarding.value } }); else await db.setting.deleteMany({ where: { gymId: gym.id, key: 'beginner_onboarding' } });
      await db.onboardingMilestone.update({ where: { id: milestone.id }, data: { status: 'PENDING', completedAt: null, completedById: null, notes: null } });
      await db.dietPlan.deleteMany({ where: { gymId: gym.id, memberId: member.id } });
      await db.$disconnect();
    }
  });

  test('Task 5: POS is hidden when its feature flag is off', async ({ page }) => {
    const db = new PrismaClient(); const manager = await db.user.findUniqueOrThrow({ where: { email: USERS.branchManager } }); const gym = await db.gym.findUniqueOrThrow({ where: { id: manager.gymId } });
    const prior = await db.setting.findUnique({ where: { gymId_key: { gymId: gym.id, key: 'micro_pos' } } });
    try {
      await db.setting.upsert({ where: { gymId_key: { gymId: gym.id, key: 'micro_pos' } }, create: { gymId: gym.id, key: 'micro_pos', value: 'false' }, update: { value: 'false' } });
      await login(page, USERS.branchManager, '/'); await page.goto('/pos');
      // A switched-off module never renders; the user lands on the locked explainer instead.
      await expect(page).toHaveURL(/\/locked\?feature=micro_pos/);
      await expect(page.getByText('switched off for your gym')).toBeVisible();
      await expect(page.getByRole('button', { name: /Complete Sale|Checkout/i })).toHaveCount(0);
    } finally {
      if (prior) await db.setting.update({ where: { id: prior.id }, data: { value: prior.value } }); else await db.setting.deleteMany({ where: { gymId: gym.id, key: 'micro_pos' } });
      await db.$disconnect();
    }
  });
  test('Capture screenshots of all key routes', async ({ page }, testInfo) => {
    const screenshotDir = path.join(process.cwd(), 'test-results', 'responsive-audit');
    if (!fs.existsSync(screenshotDir)) {
      fs.mkdirSync(screenshotDir, { recursive: true });
    }

    // Helper to format viewport name
    const projectName = testInfo.project.name.toLowerCase().replace(/ /g, '-');
    const viewport = testInfo.project.use.viewport;
    const viewportStr = viewport ? `${viewport.width}x${viewport.height}` : 'unknown';

    // Login as branch staff (chain owners land on /hq instead).
    await login(page, USERS.branchManager, '/');
    await expect(page.locator('h1:has-text("Dashboard")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `dashboard-${projectName}-${viewportStr}.png`), fullPage: true });

    // All Members
    await page.goto('/members');
    await expect(page.locator('h1:has-text("All Members")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `members-${projectName}-${viewportStr}.png`), fullPage: true });

    // Add Member
    await page.goto('/members/new');
    await expect(page.locator('text=Register New Member').first()).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `add-member-${projectName}-${viewportStr}.png`), fullPage: true });

    // Partially Paid
    await page.goto('/partially-paid');
    await expect(page.locator('h1:has-text("Partially Paid")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `partially-paid-${projectName}-${viewportStr}.png`), fullPage: true });

    // Unpaid Members
    await page.goto('/unpaid');
    await expect(page.locator('h1:has-text("Unpaid Members")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `unpaid-${projectName}-${viewportStr}.png`), fullPage: true });

    // Payment History
    await page.goto('/payments');
    await expect(page.locator('h1:has-text("Payment History")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `payments-${projectName}-${viewportStr}.png`), fullPage: true });

    // Settings
    await page.goto('/settings');
    await expect(page.locator('h1:has-text("Settings")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `settings-${projectName}-${viewportStr}.png`), fullPage: true });

    // Reports & Analytics
    await page.goto('/reports');
    await expect(page.locator('h1:has-text("Reports & Analytics")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `reports-${projectName}-${viewportStr}.png`), fullPage: true });

    // Retention Hub (Absence & Win-Back)
    await page.goto('/retention');
    await expect(page.locator('h1:has-text("Retention & Revenue-Leak Hub")')).toBeVisible();
    await expect(page.locator('text=3-Day Absence Radar').first()).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `retention-${projectName}-${viewportStr}.png`), fullPage: true });

    await page.goto('/retention?tab=winback');
    await expect(page.locator('text=Win-Back Queue').first()).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `retention-winback-${projectName}-${viewportStr}.png`), fullPage: true });

    // Cash Drawer Shift Close
    await page.goto('/cash-close');
    await expect(page.locator('h1:has-text("Cash Drawer Shift Settlement")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `cash-close-${projectName}-${viewportStr}.png`), fullPage: true });

    // Manager Audit Log Viewer
    await page.goto('/audit-log');
    await expect(page.locator('h1:has-text("Audit Trail & Activity Log")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `audit-log-${projectName}-${viewportStr}.png`), fullPage: true });

    // Task 4: Google Review Booster
    await page.goto('/retention?tab=reviews');
    await expect(page.locator('text=Google Review Booster').first()).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `retention-reviews-${projectName}-${viewportStr}.png`), fullPage: true });

    // Task 4: Leads CRM with Rate Card QR Poster
    await page.goto('/leads');
    await expect(page.locator('h1:has-text("Leads CRM")')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, `leads-crm-${projectName}-${viewportStr}.png`), fullPage: true });
  });

  // Task 4: Public Digital Rate-Card & QR Lead Funnel (public, unauthenticated)
  test('Task 4: Public rate card loads without login', async ({ page }) => {
    const db = new PrismaClient();
    const manager = await db.user.findUniqueOrThrow({ where: { email: USERS.branchManager }, select: { gym: { select: { slug: true } } } });
    await db.$disconnect();
    await page.goto(`/join/${manager.gym.slug}`);
    await expect(page.locator('text=Unlock Membership Plans & Rates')).toBeVisible();
    await expect(page.locator('input[name="name"]')).toBeVisible();
    await expect(page.locator('input[name="phone"]')).toBeVisible();
  });

  // Task 4: Instagram ROI page loads when feature enabled
  test('Task 4: Instagram ROI page loads when feature enabled', async ({ page }) => {
    await login(page, USERS.branchManager, '/');
    await page.goto('/settings');
    const igCheckbox = page.locator('input#instagram_roi');
    if (!(await igCheckbox.isChecked())) {
      await igCheckbox.check();
      await page.locator('button:has-text("Save Module Flags")').click();
      const saved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/settings'));
      await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, save' }).click();
      await saved;
      await page.waitForLoadState('load');
    }
    await page.goto('/marketing/instagram');
    await expect(page.locator('h2:has-text("Instagram Post / Reel Attribution")')).toBeVisible();
    await expect(page.locator('button:has-text("Log Post / Reel")')).toBeVisible();
  });

  // Receipts are printable HTML tax invoices (print → "Save as PDF"), not file downloads.
  test('Receipt opens as a printable receipt', async ({ page, request }) => {
    await login(page, USERS.branchManager, '/');

    await page.goto('/receipts');
    const firstReceipt = page.locator('a[href^="/receipts/"]').first();
    await expect(firstReceipt).toBeVisible();
    const id = (await firstReceipt.getAttribute('href'))!.split('/').pop()!.split('?')[0];

    const res = await page.request.get(`/api/receipts/${id}`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/html');
    expect(res.headers()['cache-control']).toContain('no-store');
    expect(await res.text()).toContain('Total Paid');

    // Signed out, the same receipt is not served.
    const anon = await request.get(`/api/receipts/${id}`, { maxRedirects: 0 });
    expect([302, 303, 307, 401]).toContain(anon.status());
  });
});

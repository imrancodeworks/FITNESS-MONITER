import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { MatrixGym, MATRIX_GYM_ID, platformAdminLogin, staffLogin } from "./matrix-fixtures";

const db = new PrismaClient();
const gym = new MatrixGym();
const run = String(Date.now()).slice(-6);

test.beforeAll(async () => { await gym.capture(); });
test.afterAll(async () => {
  await db.member.updateMany({ where: { gymId: MATRIX_GYM_ID, fullName: { startsWith: `Limit ${run}` } }, data: { isArchived: true } });
  await gym.restore();
  await db.$disconnect();
});

const activeMembers = () => db.member.count({ where: { gymId: MATRIX_GYM_ID, isArchived: false } });

/** Brings the gym to `total` active members directly, without touching the limit. */
async function fillTo(total: number) {
  const have = await activeMembers();
  await db.member.createMany({ data: Array.from({ length: total - have }, (_, i) => ({ gymId: MATRIX_GYM_ID, memberId: `L${run}-${have + i}`, fullName: `Limit ${run} filler ${have + i}`, phoneNumber: `6${run}${String(have + i).padStart(3, "0")}` })) });
}

async function register(page: Page, n: number) {
  await page.goto("/members/new");
  await page.fill('input[name="fullName"]', `Limit ${run} member ${n}`);
  await page.fill('input[name="phoneNumber"]', `7${run}${String(n).padStart(3, "0")}`);
  await page.locator('select[name="planId"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: "Register Member" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Yes, register" }).click();
}

async function setLimit(page: Page, limit: number) {
  await page.goto(`/super-admin/gyms/${MATRIX_GYM_ID}`);
  await page.getByLabel("Active members", { exact: true }).fill(String(limit));
  await page.getByRole("button", { name: "Save limits" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: /^(ok|yes|confirm|save)/i }).click();
  await expect.poll(async () => (await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID } })).maxActiveMembers).toBe(limit);
}

test("Super-Admin raises the member limit from 50 to 60 and the gym can add exactly ten more", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const before = await activeMembers();
  const base = Math.max(50, before + 1);
  const admin = await (await browser.newContext()).newPage();
  await platformAdminLogin(admin, db);
  await setLimit(admin, base);
  await fillTo(base - 1);

  await staffLogin(page, "manager.kny@aimrix.demo");
  await register(page, 1);
  await expect(page.getByText("Member registered successfully.")).toBeVisible();
  await register(page, 2);
  await expect(page.getByText(/Plan limit reached/)).toBeVisible();
  expect(await activeMembers()).toBe(base);

  await setLimit(admin, base + 10);
  await register(page, 3);
  await expect(page.getByText("Member registered successfully.")).toBeVisible();
  await fillTo(base + 9);
  await register(page, 4);
  await expect(page.getByText("Member registered successfully.")).toBeVisible();
  await register(page, 5);
  await expect(page.getByText(/Plan limit reached/)).toBeVisible();
  expect(await activeMembers()).toBe(base + 10);
});

test("a manager who forgot the password is reset by Super-Admin and must choose a new one", async ({ page, browser }) => {
  const email = `forgot.${run}@example.test`;
  const owner = await db.user.create({ data: { gymId: MATRIX_GYM_ID, email, name: "Forgetful Manager", role: "BRANCH_MANAGER", password: "unusable" } });
  try {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page.getByRole("heading", { name: "Forgot password?" })).toBeVisible();

    const admin = await (await browser.newContext()).newPage();
    await platformAdminLogin(admin, db);
    await admin.goto(`/super-admin/gyms/${MATRIX_GYM_ID}`);
    await admin.getByLabel("Their login email").fill(email);
    await admin.getByRole("button", { name: "Reset password" }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: /^(ok|yes|confirm|reset)/i }).click();
    const temporary = await admin.locator("code").innerText();

    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(temporary);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page).toHaveURL(/\/account\/password/);
    expect((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).sessionVersion).toBe(owner.sessionVersion + 1);
  } finally {
    await db.user.delete({ where: { id: owner.id } });
  }
});

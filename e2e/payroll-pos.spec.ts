import { expect, test, type Browser, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { MatrixGym, MATRIX_GYM_ID, staffLogin, STAFF, memberLink } from "./matrix-fixtures";
import { istDateKey } from "../src/shared/ist-date";

loadEnvConfig(process.cwd());

test.describe.configure({ mode: "serial" });

const BASE = `http://localhost:${process.env.PLAYWRIGHT_PORT || "8890"}`;
const gym = new MatrixGym();
const db = gym.db;
const RUN = Date.now().toString(36).toUpperCase();
const month = istDateKey(new Date()).slice(0, 7);
const trainerName = `Pay Trainer ${RUN}`;
const itemName = `Shake ${RUN}`;
let trainerId = "";
let itemId = "";
let memberDbId = "";

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: BASE, viewport: test.info().project.use.viewport });
  const page = await context.newPage();
  await staffLogin(page, email);
  return page;
}

const dialog = (page: Page) => page.getByRole("alertdialog");
const paidRows = () => db.payrollPayment.findMany({ where: { gymId: MATRIX_GYM_ID, month } });

test.beforeAll(async () => {
  await gym.capture();
  await gym.setTier("ENTERPRISE");
  await db.payrollPayment.deleteMany({ where: { gymId: MATRIX_GYM_ID } });
  trainerId = (await db.trainer.create({ data: { gymId: MATRIX_GYM_ID, name: trainerName, phone: "+919800000001", joinedOn: new Date(`${month}-01T00:00:00+05:30`) } })).id; // whole month, so the figures do not depend on the day the test runs
  itemId = (await db.posItem.create({ data: { gymId: MATRIX_GYM_ID, name: itemName, category: "SHAKE", unitPrice: 120 } })).id;
  memberDbId = (await db.member.create({ data: { gymId: MATRIX_GYM_ID, memberId: `LOOP-${RUN}`, fullName: `Loop Member ${RUN}`, phoneNumber: `+9198${String(Date.now()).slice(-8)}` } })).id;
});

test.afterAll(async () => {
  await db.payrollPayment.deleteMany({ where: { gymId: MATRIX_GYM_ID } });
  await db.posSale.deleteMany({ where: { itemId } });
  await db.posItem.deleteMany({ where: { id: itemId } });
  await db.trainer.deleteMany({ where: { id: trainerId } });
  await db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: { in: ["payrollBonusAmount", "payrollBonusLabel", "defaultPtCommissionPercent"] } } });
  await db.member.update({ where: { id: memberDbId }, data: { isArchived: true } });
  await gym.restore();
});

test("payroll: set a salary, add a bonus, run it once, undo it", async ({ browser }) => {
  const page = await signedIn(browser, STAFF.BRANCH_MANAGER);

  // Common bonus from Settings, saved through its OK dialog.
  await page.goto("/settings");
  await page.getByLabel("Common monthly bonus per employee (₹)").fill("100");
  await page.getByLabel("Bonus note").fill("Festival bonus");
  await page.getByRole("button", { name: "Save Payroll Settings" }).click();
  await dialog(page).getByRole("button", { name: "Yes, save" }).click();
  await expect.poll(async () => (await db.setting.findUnique({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: "payrollBonusAmount" } } }))?.value).toBe("100");

  await page.goto("/reports/trainers");
  await expect(page.getByRole("heading", { name: "Payroll" })).toBeVisible();
  await expect(page.getByLabel(`Bonus for ${trainerName}`)).toHaveValue("100");

  // Salary: Cancel changes nothing, OK saves.
  await page.getByRole("button", { name: `Set salary for ${trainerName}` }).click();
  await page.getByLabel("Fixed monthly salary (₹)").fill("15000");
  await page.getByRole("button", { name: "Cancel" }).click();
  expect((await db.trainer.findUniqueOrThrow({ where: { id: trainerId } })).baseMonthlySalary).toBe(0);
  await page.getByRole("button", { name: `Set salary for ${trainerName}` }).click();
  await page.getByLabel("Fixed monthly salary (₹)").fill("15000");
  await page.getByLabel(/PT commission/).fill("25");
  await page.getByRole("button", { name: "OK, save" }).click();
  await expect(page.getByRole("status")).toContainText("Salary saved");

  // Bonus for one chosen employee only.
  await page.getByLabel("Bonus for", { exact: true }).selectOption(`TRAINER:${trainerId}`);
  await page.getByLabel("Bonus amount (₹)").fill("750");
  await page.getByRole("button", { name: "Apply bonus" }).click();
  await expect(page.getByLabel(`Bonus for ${trainerName}`)).toHaveValue("750");

  await page.getByRole("button", { name: /^Run payroll/ }).click();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  expect(await paidRows()).toHaveLength(0);

  await page.getByRole("button", { name: /^Run payroll/ }).click();
  await dialog(page).getByRole("button", { name: "OK, record payment" }).click();
  await expect(page.getByRole("status")).toContainText("Payroll recorded");
  const rows = await paidRows();
  const mine = rows.find((r) => r.payeeId === trainerId)!;
  expect(mine).toMatchObject({ baseSalary: 15000, bonus: 750, totalAmount: 15750, paymentMode: "BANK_TRANSFER", bonusNote: "Festival bonus" });
  expect(rows.filter((r) => r.payeeId !== trainerId).every((r) => r.bonus === 100), "everyone else gets the common bonus").toBe(true);
  expect(new Set(rows.map((r) => `${r.payeeType}:${r.payeeId}`)).size).toBe(rows.length);
  await expect(page.getByRole("button", { name: /^Run payroll/ })).toHaveCount(0);

  const csv = await page.request.get(`/api/reports/trainers?month=${month}`);
  expect(await csv.text()).toContain(`${trainerName},Trainer,15000,0,0,750,15750,Paid,BANK_TRANSFER`);
  await page.goto("/reports/profit-loss");
  await expect(page.getByText(/staff & bonus/).first()).toBeVisible();

  await page.goto("/reports/trainers");
  const row = page.getByRole("row", { name: new RegExp(trainerName) });
  await row.getByRole("button", { name: "Undo" }).click();
  await dialog(page).getByRole("button", { name: "OK, undo" }).click();
  await expect(page.getByRole("status")).toContainText("Payment removed");
  expect((await paidRows()).some((r) => r.payeeId === trainerId)).toBe(false);
  await page.context().close();

  const desk = await signedIn(browser, STAFF.FRONT_DESK);
  await desk.goto("/reports/trainers");
  await expect(desk).not.toHaveURL(/reports\/trainers/);
  await desk.context().close();
});

test("counter: cart, Cancel, then OK with GPay / UPI", async ({ browser }) => {
  const page = await signedIn(browser, STAFF.FRONT_DESK);
  await page.goto("/pos");
  const item = page.getByRole("button", { name: new RegExp(`^${itemName}`) });
  await item.click();
  await item.click();
  await page.getByRole("radio", { name: "GPay / UPI" }).check();
  await page.getByLabel("UPI reference (optional)").fill("412233445566");

  await page.getByRole("button", { name: "Confirm sale" }).click();
  await expect(dialog(page)).toContainText("₹240");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  expect(await db.posSale.count({ where: { itemId } })).toBe(0);

  await page.getByRole("button", { name: "Confirm sale" }).click();
  await dialog(page).getByRole("button", { name: "OK, payment received" }).click();
  await expect(page.getByRole("status")).toContainText("Sale saved");
  const sales = await db.posSale.findMany({ where: { itemId } });
  expect(sales).toHaveLength(1);
  expect(sales[0]).toMatchObject({ quantity: 2, totalAmount: 240, paymentMode: "UPI", notes: "UPI ref: 412233445566" });
  await expect(page.getByText("Tap an item to add it.")).toBeVisible();
  await page.context().close();
});

test("member app: an archived member is sent to sign-in instead of looping", async ({ browser }) => {
  await db.setting.upsert({
    where: { gymId_key: { gymId: MATRIX_GYM_ID, key: "member_app_otp" } },
    create: { gymId: MATRIX_GYM_ID, key: "member_app_otp", value: "true" },
    update: { value: "true" },
  });
  const context = await browser.newContext({ baseURL: BASE });
  const page = await context.newPage();
  await page.goto(memberLink(memberDbId));
  await expect(page).toHaveURL(/\/m$/);
  await db.member.update({ where: { id: memberDbId }, data: { isArchived: true } });
  await page.goto("/m");
  await expect(page).toHaveURL(/\/m\/login\?expired=1/);
  await expect(page.getByRole("heading", { name: "Member Pass" })).toBeVisible();
  expect((await page.request.get("/m/pass")).status()).toBe(404);
  await context.close();
});

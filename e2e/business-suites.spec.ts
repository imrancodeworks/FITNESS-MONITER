import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { USERS, login } from "./helpers";

test.describe("Business suites: real multi-step gym workflows", () => {
  test("Suite A: visitor lead becomes a paying member with an escaped receipt and void audit", async ({ page }) => {
    const browserErrors: string[] = [];
    page.on("pageerror", (error) => browserErrors.push(error.message));
    const db = new PrismaClient();
    const manager = await db.user.findUniqueOrThrow({ where: { email: USERS.branchManager }, select: { gymId: true } });
    const gym = await db.gym.findUniqueOrThrow({ where: { id: manager.gymId }, select: { slug: true } });
    const plan = await db.membershipPlan.findFirstOrThrow({ where: { gymId: manager.gymId, isActive: true, fee: { gt: 100 } }, select: { id: true, fee: true } });
    const phone = `98${Date.now().toString().slice(-8)}`;
    const injectedName = `<img src=x onerror=window.__businessSuiteXss=true>`;
    let memberId: string | null = null;
    try {
      await page.goto(`/join/${gym.slug}`);
      await expect(page.getByText("Unlock Membership Plans & Rates")).toBeVisible();
      await page.fill('input[name="name"]', injectedName);
      await page.fill('input[name="phone"]', phone);
      await page.getByRole("button", { name: "View Membership Rates" }).click();
      await expect(page.getByText(/Rate Card Unlocked/)).toBeVisible();
      const lead = await db.lead.findFirstOrThrow({ where: { gymId: manager.gymId, phone: `+91${phone}` }, select: { id: true } });

      await login(page, USERS.branchManager, "/");
      await page.goto("/leads");
      await expect(page.getByText(injectedName).first()).toBeVisible();
      await page.locator(`a[href="/members/new?leadId=${lead.id}"]`).click();
      await expect(page.getByText(/Converting lead/)).toBeVisible();
      const memberCode = `BS-${Date.now()}`;
      await page.locator('input[name="memberId"]').fill(memberCode);
      await page.locator('select[name="planId"]').selectOption(plan.id);
      await page.locator('input[name="amountPaid"]').fill("100");
      await page.locator('input[name="amountPaid"]').press("Enter");
      await page.getByRole("alertdialog").getByRole("button", { name: "Yes, register" }).click();
      await expect(page).toHaveURL(/\/members\/[0-9a-f-]+(\?done=created)?$/i);
      const member = await db.member.findFirstOrThrow({ where: { gymId: manager.gymId, phoneNumber: phone }, select: { id: true } });
      memberId = member.id;
      const membership = await db.membership.findFirstOrThrow({ where: { gymId: manager.gymId, memberId: member.id }, orderBy: { createdAt: "desc" }, select: { id: true, fee: true } });
      expect(await db.lead.findFirst({ where: { id: lead.id, gymId: manager.gymId, status: "WON", convertedMemberId: member.id }, select: { id: true } })).not.toBeNull();
      const firstPayment = await db.payment.findFirstOrThrow({ where: { gymId: manager.gymId, memberId: member.id, isReversed: false }, select: { id: true, amount: true } });
      expect(firstPayment.amount).toBe(100);
      const receiptResponse = await page.request.get(`/api/receipts/${firstPayment.id}`);
      expect(receiptResponse.status()).toBe(200);
      const receipt = await receiptResponse.text();
      expect(receipt).toContain("&lt;img");
      expect(receipt).not.toContain(injectedName);

      await page.goto(`/payments/new?membershipId=${membership.id}`);
      await expect(page.getByRole("heading", { name: "Collect Fee" })).toBeVisible();
      await page.getByRole("button", { name: /^Confirm/ }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Yes, record" }).click();
      await expect(page).toHaveURL(/\/receipts\/[0-9a-f-]+/i);
      const remainingPayment = await db.payment.findFirstOrThrow({ where: { gymId: manager.gymId, memberId: member.id, isReversed: false, id: { not: firstPayment.id } }, select: { id: true } });

      await page.goto(`/receipts/${firstPayment.id}`);
      await page.getByText("Cancel this payment…").click();
      await page.locator('input[name="reason"]').fill("E2E receipt lifecycle reversal");
      await page.getByRole("button", { name: "Cancel payment" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Yes, cancel payment" }).click();
      await expect(page.getByRole("status")).toContainText("This payment was cancelled");
      await page.goto("/audit-log?action=PAYMENT_VOIDED");
      await expect(page.getByRole("row").filter({ hasText: "PAYMENT_VOIDED" }).first()).toBeVisible();

      // Keep ledger history intact while making the test member non-operational.
      await page.goto(`/receipts/${remainingPayment.id}`);
      await page.getByText("Cancel this payment…").click();
      await page.locator('input[name="reason"]').fill("E2E cleanup after receipt lifecycle");
      await page.getByRole("button", { name: "Cancel payment" }).click();
      await db.member.updateMany({ where: { id: member.id, gymId: manager.gymId }, data: { isArchived: true } });
      expect(browserErrors).toEqual([]);
    } finally {
      if (!memberId) await db.lead.deleteMany({ where: { gymId: manager.gymId, phone: `+91${phone}` } });
      await db.$disconnect();
    }
  });

  test("Suite B: desk and trainer finance routes stay blocked while manager phone masking is enforced", async ({ page }) => {
    const db = new PrismaClient();
    const manager = await db.user.findUniqueOrThrow({ where: { email: USERS.branchManager }, select: { gymId: true } });
    const fixture = await db.member.findFirstOrThrow({ where: { gymId: manager.gymId, isArchived: false }, select: { id: true, phoneNumber: true } });
    const trainer = await db.user.findUniqueOrThrow({ where: { email: "trainer.arjun@aimrix.demo" }, select: { trainerId: true } });
    const trainerPackage = await db.personalTrainingSession.findFirstOrThrow({ where: { gymId: manager.gymId, trainerId: trainer.trainerId ?? "" }, select: { memberId: true } });
    const trainerMember = await db.member.findFirstOrThrow({ where: { id: trainerPackage.memberId, gymId: manager.gymId }, select: { id: true, phoneNumber: true } });
    const existing = await db.setting.findUnique({ where: { gymId_key: { gymId: manager.gymId, key: "mask_member_phones_for_staff" } }, select: { id: true, value: true } });
    try {
      await db.setting.upsert({ where: { gymId_key: { gymId: manager.gymId, key: "mask_member_phones_for_staff" } }, create: { gymId: manager.gymId, key: "mask_member_phones_for_staff", value: "true" }, update: { value: "true" } });
      for (const [email, home] of [["desk.kny@aimrix.demo", "/"], ["trainer.arjun@aimrix.demo", "/trainer-portal"]] as const) {
        await login(page, email, home);
        await page.goto("/reports/profit-loss");
        await expect(page).toHaveURL(new RegExp(`${home.replace("/", "\\/")}$`));
        for (const route of ["/api/export/profit-loss", "/api/export/members"]) expect((await page.request.get(route)).status()).toBe(403);
        if (email === "desk.kny@aimrix.demo") {
          for (const route of ["/members", "/retention", "/leads"]) {
            await page.goto(route);
            expect(await page.locator("body").innerText()).not.toContain(fixture.phoneNumber);
            const hrefs = await page.locator('a[href*="wa.me"]').evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href));
            expect(hrefs.some((href) => href.includes(fixture.phoneNumber.replace(/^\+91/, "")))).toBe(false);
          }
          await page.goto(`/members/${fixture.id}`);
          expect(await page.locator("body").innerText()).not.toContain(fixture.phoneNumber);
        } else {
          await page.goto(`/trainer-portal/members/${trainerMember.id}`);
          expect(await page.locator("body").innerText()).not.toContain(trainerMember.phoneNumber);
        }
        await page.goto("/logout");
      }
    } finally {
      if (existing) await db.setting.update({ where: { id: existing.id }, data: { value: existing.value } });
      else await db.setting.deleteMany({ where: { gymId: manager.gymId, key: "mask_member_phones_for_staff" } });
      await db.$disconnect();
    }
  });

  test("Suite C: manager records, voids, exports and audits monthly operating expenses", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error" && /hydration|server rendered|react/i.test(message.text())) errors.push(message.text()); });
    const db = new PrismaClient();
    const manager = await db.user.findUniqueOrThrow({ where: { email: USERS.branchManager }, select: { gymId: true } });
    try {
    await login(page, USERS.branchManager, "/");
    await page.goto("/reports/profit-loss");
    await expect(page.getByRole("heading", { name: "Monthly Profit & Loss" })).toBeVisible();
    const rent = `=2+2 ${Date.now()}`;
    const power = `Business suite power ${Date.now()}`;
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Record expense" }) });
    const add = async (title: string, category: string, amount: string) => {
      await form.locator('input[name="title"]').fill(title);
      await form.locator('select[name="category"]').selectOption(category);
      await form.locator('input[name="amount"]').fill(amount);
      await form.locator('select[name="paymentMode"]').selectOption("CASH");
      await form.getByRole("button", { name: "Record expense" }).click();
      await expect(page.getByRole("row").filter({ hasText: title })).toContainText("Recorded");
    };
    await add(rent, "RENT", "12345");
    await add(power, "ELECTRICITY_UTILITIES", "5500");
    const rentRow = page.getByRole("row").filter({ hasText: rent });
    await rentRow.getByRole("button", { name: "Void" }).click();
    await expect(rentRow).toContainText("Voided");
    const response = await page.request.get(new URL(page.url()).origin + "/api/export/profit-loss?month=" + (await page.locator("#month").inputValue()));
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("private, no-store");
    const csv = await response.text();
    expect(csv).toContain(power);
    expect(csv).toContain(`'${rent}`);
    const [rentRowDb, powerRowDb] = await Promise.all([
      db.gymExpense.findFirstOrThrow({ where: { gymId: manager.gymId, title: rent }, select: { id: true } }),
      db.gymExpense.findFirstOrThrow({ where: { gymId: manager.gymId, title: power }, select: { id: true } }),
    ]);
    const audits = await db.auditLog.findMany({ where: { gymId: manager.gymId, entity: "GymExpense", entityId: { in: [rentRowDb.id, powerRowDb.id] }, action: { in: ["EXPENSE_RECORDED", "EXPENSE_VOIDED"] } }, select: { action: true, entityId: true } });
    expect(audits).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "EXPENSE_RECORDED", entityId: rentRowDb.id }),
      expect.objectContaining({ action: "EXPENSE_RECORDED", entityId: powerRowDb.id }),
      expect.objectContaining({ action: "EXPENSE_VOIDED", entityId: rentRowDb.id }),
    ]));
    expect(errors).toEqual([]);
    await page.goto("/reports/profit-loss");
    await page.getByRole("row").filter({ hasText: power }).getByRole("button", { name: "Void" }).click();
    } finally {
      await db.$disconnect();
    }
  });

  test("Suite D: themed dashboard and finance screens have no overflow or hydration errors", async ({ page }) => {
    const browserErrors: string[] = [];
    page.on("pageerror", (error) => browserErrors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error" && /hydration|server rendered|react/i.test(message.text())) browserErrors.push(message.text()); });
    await login(page, USERS.branchManager, "/");
    for (const route of ["/", "/members", "/payments", "/retention", "/leads", "/reports/profit-loss"]) {
      await page.goto(route, { waitUntil: "domcontentloaded", timeout: 12_000 });
      const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
      expect(dimensions.content, `${route} overflowed at ${dimensions.viewport}px`).toBeLessThanOrEqual(dimensions.viewport + 1);
    }
    expect(browserErrors).toEqual([]);
  });
});

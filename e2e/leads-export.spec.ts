import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { PrismaClient } from "@prisma/client";
import { staffLogin, STAFF, MATRIX_GYM_ID } from "./matrix-fixtures";

const db = new PrismaClient();

test.afterAll(async () => { await db.$disconnect(); });

test("a manager downloads every lead as Excel and PDF; the front desk cannot", async ({ page, browser }) => {
  // Old and lost, so the board hides it; a non-Latin name must not break the PDF; a formula must stay text.
  const name = `=HYPERLINK("x") முருகன் ${Date.now()}`;
  const lead = await db.lead.create({ data: { gymId: MATRIX_GYM_ID, name, phone: "+919876501234", status: "LOST", createdAt: new Date("2025-01-01"), updatedAt: new Date("2025-01-01") } });
  try {
    await staffLogin(page, STAFF.BRANCH_MANAGER);
    await page.goto("/leads");
    const save = async (label: string) => {
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: label }).click()]);
      return readFile(await download.path());
    };

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await save("Download Excel")) as unknown as ArrayBuffer);
    const names = workbook.getWorksheet("Leads")!.getColumn(1).values;
    expect(names).toContain(name);
    expect(names.length - 2).toBe(await db.lead.count({ where: { gymId: MATRIX_GYM_ID } }));

    expect((await PDFDocument.load(await save("Download PDF"))).getPageCount()).toBeGreaterThan(0);

    const desk = await (await browser.newContext()).newPage();
    await staffLogin(desk, STAFF.FRONT_DESK);
    await desk.goto("/leads");
    await expect(desk.getByRole("link", { name: "Download Excel" })).toHaveCount(0);
    expect((await desk.request.get("/api/export/leads?format=xlsx")).status()).toBe(403);
  } finally {
    await db.lead.delete({ where: { id: lead.id } });
  }
});

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test, type Browser } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// Run with:  TENANT_SCHEMAS=1 npx playwright test --project="Company schemas"
test.skip(process.env.TENANT_SCHEMAS !== "1", "needs TENANT_SCHEMAS=1");

const shared = new PrismaClient();
const run = String(Date.now()).slice(-7);
const FIRST = "First-password-123";
const NEXT = "Chosen-password-456";

function createCompany(name: string) {
  const email = `owner-${name}-${run}@example.test`;
  const result = spawnSync(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"), "scripts/companies.ts", "create", `--name=Company ${name}`, `--slug=co-${name}-${run}`, `--owner-email=${email}`, `--owner-name=Owner ${name}`, "--tier=enterprise"], { env: { ...process.env, TENANT_OWNER_PASSWORD: FIRST }, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  const line = result.stdout.split("\n").find((l) => l.includes('"CREATED"'))!;
  return { email, schema: (JSON.parse(line) as { schema: string }).schema };
}

const inSchema = async <T>(schema: string, sql: string) => (await shared.$queryRawUnsafe<T[]>(sql.replaceAll("$s", `"${schema}"`)));
const names = async (schema: string) => (await inSchema<{ fullName: string }>(schema, `SELECT "fullName" FROM $s."Member" ORDER BY 1`)).map((r) => r.fullName);

async function ownerAddsMember(browser: Browser, email: string, member: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(FIRST);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/account\/password/);
  await page.getByLabel(/current/i).fill(FIRST);
  await page.getByLabel(/^new password/i).fill(NEXT);
  await page.getByLabel(/confirm|repeat/i).fill(NEXT);
  await page.getByRole("button", { name: /password/i }).click();
  await expect(page).not.toHaveURL(/\/account\/password/);
  await page.goto("/members/new");
  await page.fill('input[name="fullName"]', member);
  await page.fill('input[name="phoneNumber"]', "9876500001");
  await page.locator('select[name="planId"]').selectOption({ index: 1 });
  await page.getByRole("button", { name: "Register Member" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Yes, register" }).click();
  await expect(page.getByText("Member registered successfully.")).toBeVisible();
  return page;
}

test.afterAll(async () => { await shared.$disconnect(); });

test("each company gets its own tables and never sees another's", async ({ browser }) => {
  test.setTimeout(180_000);
  const a = createCompany("alpha");
  const b = createCompany("beta");
  expect(a.schema).not.toBe(b.schema);

  // Same structure as the shared schema: columns, indexes, constraints and triggers.
  const shape = async (schema: string) => inSchema<{ x: string }>(schema, `
    SELECT x FROM (
      SELECT 'col ' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable AS x FROM information_schema.columns WHERE table_schema = '${schema}' AND table_name <> '_prisma_migrations'
      UNION ALL SELECT 'idx ' || indexname FROM pg_indexes WHERE schemaname = '${schema}' AND tablename <> '_prisma_migrations'
      UNION ALL SELECT 'con ' || c.conname FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace JOIN pg_class t ON t.oid = c.conrelid WHERE n.nspname = '${schema}' AND t.relname <> '_prisma_migrations'
      UNION ALL SELECT 'trg ' || g.tgname FROM pg_trigger g JOIN pg_class t ON t.oid = g.tgrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = '${schema}' AND NOT g.tgisinternal
    ) s ORDER BY 1`);
  expect(await shape(a.schema)).toEqual(await shape("public"));

  const before = await shared.member.count();
  const pageA = await ownerAddsMember(browser, a.email, `Alpha Member ${run}`);
  const pageB = await ownerAddsMember(browser, b.email, `Beta Member ${run}`);

  expect(await names(a.schema)).toEqual([`Alpha Member ${run}`]);
  expect(await names(b.schema)).toEqual([`Beta Member ${run}`]);
  expect(await shared.member.count(), "nothing lands in the shared tables").toBe(before);

  // Staff the owner adds belong to the same company and sign in from the same page.
  const deskEmail = `desk-${run}@example.test`;
  await pageA.goto("/staff");
  await pageA.getByRole("button", { name: /add|new/i }).first().click();
  await pageA.locator('input[name="name"]').fill("Alpha Desk");
  await pageA.locator('input[name="email"]').fill(deskEmail);
  await pageA.locator('input[name="name"]').press("Enter");
  const temporary = await pageA.locator("code").innerText();
  expect((await shared.companyLogin.findUniqueOrThrow({ where: { email: deskEmail } })).companySchema).toBe(a.schema);
  const desk = await (await browser.newContext()).newPage();
  await desk.goto("/login");
  await desk.getByLabel("Email").fill(deskEmail);
  await desk.getByLabel("Password").fill(temporary);
  await desk.getByRole("button", { name: /^sign in$/i }).click();
  await expect(desk).toHaveURL(/\/account\/password/);

  // The member download is streamed after the request handler returns; it must still read this company.
  const csv = await (await pageA.request.get("/api/export/members")).text();
  expect(csv).toContain(`Alpha Member ${run}`);
  expect(csv).not.toContain(`Beta Member ${run}`);

  await pageA.goto("/members");
  await expect(pageA.locator("main")).toContainText(`Alpha Member ${run}`);
  await expect(pageA.locator("main")).not.toContainText(`Beta Member ${run}`);

  // Company A's owner asking for company B's member by id gets nothing.
  const [other] = await inSchema<{ id: string }>(b.schema, `SELECT id FROM $s."Member" LIMIT 1`);
  await pageA.goto(`/members/${other!.id}`);
  await expect(pageA.locator("body")).not.toContainText(`Beta Member ${run}`);
  await pageB.goto("/members");
  await expect(pageB.locator("main")).not.toContainText(`Alpha Member ${run}`);

  // A plan booked by mistake can be removed (no money recorded against it), and its dues go with it.
  await pageB.getByRole("main").getByRole("link", { name: /view details/i }).first().click();
  await pageB.getByText("Cancel plan…").click();
  await pageB.getByLabel("Reason").fill("Booked by mistake");
  await pageB.getByRole("button", { name: "Cancel plan", exact: true }).click();
  await pageB.getByRole("alertdialog").getByRole("button", { name: "Yes, cancel plan" }).click();
  await expect(pageB.getByText("No active membership found.")).toBeVisible();
  expect(await inSchema(b.schema, `SELECT id FROM $s."Membership"`)).toHaveLength(0);
});

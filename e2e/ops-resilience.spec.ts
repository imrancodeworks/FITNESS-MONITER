import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { readFileSync } from "node:fs";
import { MatrixGym, MATRIX_GYM_ID, memberLink, platformAdminLogin, staffLogin, STAFF } from "./matrix-fixtures";
import { DEMO_E2E_ADMIN_EMAIL } from "./demo-admin";

loadEnvConfig(process.cwd());

/**
 * Section 8 over real HTTP against the production build:
 *  OPS-01 cron trigger authentication and dry run,
 *  OPS-03 demo sandbox (tiers, preview, reset, session isolation, live-tenant refusal),
 *  OPS-04 input hardening, security headers, auto-refresh that never disturbs the user, and
 *         the five panels at a 375 px phone width.
 * Job semantics and the audit-trail triggers are proven in tests/section8-ops-audit.test.ts.
 */

test.describe.configure({ mode: "serial" });

const BASE = `http://localhost:${process.env.PLAYWRIGHT_PORT || "8890"}`;
const gym = new MatrixGym();
const db = gym.db;
const DEMO_SLUG = "aimrix-demo";
const ORIGIN = { origin: BASE, "content-type": "application/json" };

async function context(browser: Browser, viewport?: { width: number; height: number }): Promise<BrowserContext> {
  return browser.newContext({ baseURL: BASE, ...(viewport ? { viewport, isMobile: viewport.width < 768, hasTouch: viewport.width < 768 } : {}) });
}
async function staffPage(browser: Browser, email: string, viewport?: { width: number; height: number }): Promise<Page> {
  const page = await (await context(browser, viewport)).newPage();
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
  await staffLogin(page, email);
  return page;
}
async function platformPage(browser: Browser, viewport?: { width: number; height: number }): Promise<Page> {
  const page = await (await context(browser, viewport)).newPage();
  await platformAdminLogin(page, db);
  return page;
}
const demoCounts = async (gymId: string) => ({
  members: await db.member.count({ where: { gymId, isArchived: false } }),
  memberships: await db.membership.count({ where: { gymId } }),
  payments: await db.payment.count({ where: { gymId } }),
  expenses: await db.gymExpense.count({ where: { gymId } }),
});

test.beforeAll(async () => {
  await gym.capture();
});
test.afterAll(async () => {
  await gym.restore();
});

test("OPS-01 cron trigger: 401 without the exact Bearer secret; a valid dry run claims nothing", async ({ request }) => {
  for (const headers of <Record<string, string>[]>[{}, { authorization: "Bearer wrong" }, { authorization: `Basic ${process.env.CRON_SECRET}` }, { authorization: `${process.env.CRON_SECRET}` }]) {
    for (const path of ["/api/cron/reminders", "/api/cron/access-sync"]) {
      const res = await request.post(path, { headers, maxRedirects: 0 });
      expect(res.status(), `${path} ${JSON.stringify(Object.keys(headers))}`).toBe(401);
    }
  }
  expect(process.env.CRON_SECRET, "CRON_SECRET must be set for this check").toBeTruthy();
  const runsBefore = await db.jobRun.count();
  const res = await request.post("/api/cron/reminders?dryRun=1", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { ok: boolean; status: string; dryRun: boolean };
  expect(body).toMatchObject({ ok: true, status: "SUCCEEDED", dryRun: true });
  expect(await db.jobRun.count()).toBe(runsBefore);
});

test("OPS-03 demo sandbox: tiers, role preview, test data wiped by Reset, sessions isolated, live tenants refused", async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await db.platformAdmin.findUniqueOrThrow({ where: { email: DEMO_E2E_ADMIN_EMAIL }, select: { id: true } });
  await db.rateLimit.deleteMany({ where: { key: `demo:reset:${admin.id}` } });
  const live = await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { planTier: true, isDemo: true, maxActiveMembers: true } });
  expect(live.isDemo).toBe(false);

  const platform = await platformPage(browser);
  const api = (path: string, data: unknown) => platform.request.post(path, { headers: ORIGIN, data });
  const reset1 = await api("/super-admin/api/demo/reset", { confirm: true });
  expect(reset1.status()).toBe(200);
  const demo = await db.gym.findUniqueOrThrow({ where: { slug: DEMO_SLUG }, select: { id: true, isDemo: true } });
  expect(demo.isDemo).toBe(true);
  const seed = await demoCounts(demo.id);

  for (const planTier of ["STARTER", "GROWTH_PRO", "ENTERPRISE"] as const) {
    const res = await api("/super-admin/api/demo/tier", { planTier });
    expect(res.status()).toBe(200);
    expect((await db.gym.findUniqueOrThrow({ where: { id: demo.id }, select: { planTier: true } })).planTier).toBe(planTier);
  }

  // No route accepts a target gym: smuggling a live gymId in is refused before any work, and nothing changes.
  for (const [path, data] of [
    ["/super-admin/api/demo/launch", { role: "BRANCH_MANAGER", gymId: MATRIX_GYM_ID }],
    ["/super-admin/api/demo/tier", { planTier: "STARTER", gymId: MATRIX_GYM_ID }],
    ["/super-admin/api/demo/reset", { confirm: true, targetGymId: MATRIX_GYM_ID }],
  ] as const) expect((await api(path, data)).status(), path).toBe(400);
  expect(await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { planTier: true, isDemo: true, maxActiveMembers: true } })).toEqual(live);

  // Launch a manager preview in the same browser: the staff session cookie lives on "/", the platform one on "/super-admin".
  const launch = await api("/super-admin/api/demo/launch", { role: "BRANCH_MANAGER" });
  expect(launch.status()).toBe(200);
  const cookies = await platform.context().cookies();
  expect(cookies.find((c) => c.name === "session")?.path).toBe("/");
  const platformCookies = cookies.filter((c) => c.path === "/super-admin");
  expect(platformCookies.length).toBeGreaterThan(0);
  for (const c of platformCookies) expect(c.httpOnly && c.sameSite === "Strict").toBe(true);

  await platform.goto("/");
  await expect(platform.getByRole("button", { name: "Exit Demo" })).toBeVisible();
  // The preview cannot be pointed at a live gym through the branch cookie.
  await platform.context().addCookies([{ name: "active_gym", value: MATRIX_GYM_ID, url: BASE }]);
  await platform.goto("/members");
  await expect(platform.getByText("Aimrix Demo Fitness Club").filter({ visible: true }).first()).toBeVisible();
  await expect(platform.getByText("Aimrix Koramangala")).toHaveCount(0);

  // "Test members/payments" created in the sandbox.
  const user = await db.user.findFirstOrThrow({ where: { gymId: demo.id, role: "BRANCH_MANAGER", isActive: true }, select: { id: true } });
  const extra = await db.member.create({ data: { gymId: demo.id, memberId: `OPS3-${Date.now().toString(36)}`, fullName: "Sandbox Test Member", phoneNumber: `+9197${String(Date.now()).slice(-8)}` } });
  const ms = await db.membership.create({ data: { gymId: demo.id, memberId: extra.id, startDate: new Date(), endDate: new Date(Date.now() + 30 * 864e5), fee: 999 } });
  const pay = await db.payment.create({ data: { gymId: demo.id, memberId: extra.id, amount: 999, date: new Date(), method: "CASH", mode: "CASH", recordedById: user.id } });
  await db.paymentAllocation.create({ data: { paymentId: pay.id, membershipId: ms.id, amount: 999 } });
  expect((await demoCounts(demo.id)).members).toBe(seed.members + 1);

  // A staff (preview) session alone never reaches the platform panel.
  const previewOnly = await context(browser);
  await previewOnly.addCookies(cookies.filter((c) => c.name === "session").map((c) => ({ ...c })));
  const sneak = await previewOnly.request.post("/super-admin/api/demo/reset", { headers: ORIGIN, data: { confirm: true }, maxRedirects: 0 });
  expect([401, 404]).toContain(sneak.status());
  const sneakPage = await previewOnly.newPage();
  await sneakPage.goto("/super-admin");
  await expect(sneakPage.getByRole("heading", { name: "Demo Mode Control Center" })).toHaveCount(0);
  expect(new URL(sneakPage.url()).pathname).not.toBe("/super-admin");
  await previewOnly.close();

  // Reset: back to seed data; the preview session is revoked; the platform session survives.
  const reset2 = await api("/super-admin/api/demo/reset", { confirm: true });
  expect(reset2.status()).toBe(200);
  expect(await demoCounts(demo.id)).toEqual(seed);
  expect(await db.payment.count({ where: { id: pay.id } })).toBe(0);
  await platform.goto("/members");
  await platform.waitForURL((u) => u.pathname === "/login" || u.pathname.startsWith("/logout"));
  await platform.goto("/super-admin/demo");
  await expect(platform.getByRole("heading", { name: "Demo Mode Control Center" })).toBeVisible();

  // Exit clears the staff cookie and keeps the platform session.
  await api("/super-admin/api/demo/launch", { role: "FRONT_DESK" });
  const exit = await platform.request.post("/super-admin/api/demo/exit", { headers: ORIGIN, maxRedirects: 0 });
  expect(exit.status()).toBe(303);
  expect((await platform.context().cookies()).find((c) => c.name === "session" && c.path === "/")?.value ?? "").toBe("");
  await platform.goto("/super-admin/demo");
  await expect(platform.getByRole("heading", { name: "Demo Mode Control Center" })).toBeVisible();
  await platform.context().close();
});

test("OPS-04 API input hardening: malformed JSON 400, unknown fields 400, oversized 413 (chunked too)", async ({ request }) => {
  const json = { "content-type": "application/json" };
  const routes = ["/api/kiosk/scan", "/api/webauthn/auth/options", "/api/webauthn/auth/verify", "/api/webauthn/register/options", "/api/webauthn/register/verify"];
  for (const path of routes) {
    for (const body of ["{not json", "[1,2", "", "\u0000\u0001"]) {
      const res = await request.post(path, { headers: json, data: body });
      expect(res.status(), `${path} malformed ${JSON.stringify(body)}`).toBe(400);
      expect(await res.text()).not.toMatch(/SyntaxError|at JSON\.parse|node_modules|\.next\/server/);
    }
    const big = await request.post(path, { headers: json, data: `{"x":"${"a".repeat(5_000_000)}"}` });
    expect(big.status(), `${path} 5 MB`).toBe(413);
    // No Content-Length (chunked): cut off as soon as the cap is passed.
    const chunks = 80;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { for (let i = 0; i < chunks; i++) controller.enqueue(new TextEncoder().encode("a".repeat(65_536))); controller.close(); },
    });
    const chunked = await fetch(BASE + path, { method: "POST", headers: json, body: stream, duplex: "half" } as RequestInit & { duplex: "half" });
    expect(chunked.status, `${path} chunked 5 MB`).toBe(413);
  }
  // Super-Admin sign-in (8 KB cap, same-origin only).
  expect((await request.post("/super-admin/api/login", { headers: ORIGIN, data: "{not json" })).status()).toBe(400);
  expect((await request.post("/super-admin/api/login", { headers: ORIGIN, data: { email: "a@b.c", password: "x".repeat(20_000) } })).status()).toBe(400);
  // Device routes authenticate before reading a body at all.
  expect((await request.post("/api/hardware/punch", { headers: json, data: `{"punches":[${"{},".repeat(100_000)}{}]}` })).status()).toBe(403);
});

test("OPS-04 server actions fail closed on malformed, oversized and cross-origin payloads", async ({ browser }) => {
  const page = await staffPage(browser, STAFF.BRANCH_MANAGER);
  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as { node: Record<string, { exportedName: string }> };
  const id = Object.entries(manifest.node).find(([, v]) => v.exportedName === "createMember")![0];
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const before = await db.member.count({ where: { gymId: MATRIX_GYM_ID } });
  const send = async (body: string, extra: Record<string, string> = {}) => {
    const res = await fetch(`${BASE}/members/new`, { method: "POST", redirect: "manual", headers: { "next-action": id, accept: "text/x-component", origin: BASE, "content-type": "text/plain;charset=UTF-8", cookie, ...extra }, body });
    return { status: res.status, text: await res.text() };
  };
  for (const [label, body, extra] of [
    ["malformed", "{not json", {}],
    ["wrong argument shape", JSON.stringify([{ unexpected: 1 }]), {}],
    ["over the 1 MB action limit", "a".repeat(1_100_000), {}],
    ["cross-origin", "[]", { origin: "https://evil.example" }],
  ] as const) {
    const res = await send(body, extra);
    // Next.js decides an action's HTTP status; what matters is that nothing ran and nothing leaked.
    expect(res.status, label).toBeGreaterThanOrEqual(400);
    expect(res.text, label).not.toMatch(/TypeError|SyntaxError|at [A-Za-z]+ \(|node_modules|\.next\//);
  }
  expect((await send("[]", { "next-action": "00deadbeef00deadbeef00deadbeef00deadbeef00" })).status).toBe(409);
  expect(await db.member.count({ where: { gymId: MATRIX_GYM_ID } })).toBe(before);
  await page.context().close();
});

test("OPS-04 security headers on every panel, API, redirect and error response", async ({ request }) => {
  const paths = ["/", "/login", "/members", "/kiosk", "/trainer-portal", "/m", "/m/login", "/super-admin/login", "/api/kiosk/feed", "/api/cron/reminders", "/join/no-such-gym", "/definitely-not-a-page"];
  for (const path of paths) {
    const res = await request.get(path, { maxRedirects: 0 });
    const h = res.headers();
    expect(h["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"], path).toContain("default-src 'self'");
    expect(h["content-security-policy"], path).not.toContain("unsafe-eval");
    expect(h["x-frame-options"], path).toBe("DENY");
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"], path).toContain("microphone=()");
    expect(h["strict-transport-security"], path).toMatch(/max-age=\d{8,}; includeSubDomains/);
    expect(h["x-powered-by"], path).toBeUndefined();
  }
});

/** Counts background router refreshes (RSC fetches of the current page). */
function watchRefreshes(page: Page): { count: () => number } {
  let n = 0;
  page.on("request", (req) => {
    const h = req.headers();
    // router.refresh() refetches the current page; link prefetches (next-router-prefetch) are not refreshes.
    if (req.method() !== "GET" || h["rsc"] !== "1" || h["next-router-prefetch"] || req.resourceType() !== "fetch") return;
    if (new URL(req.url()).pathname === new URL(page.url()).pathname) n++;
  });
  return { count: () => n };
}

test("OPS-04 30 s / 45 s auto-refresh pauses while typing or with a dialog open", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await staffPage(browser, STAFF.BRANCH_MANAGER);
  await page.clock.install();
  await page.goto("/members");
  await page.waitForLoadState("networkidle");
  const refreshes = watchRefreshes(page);
  const search = page.getByPlaceholder("Search members...");

  await search.click();
  await search.pressSequentially("half-typed");
  await page.clock.runFor(31_000);
  await page.waitForTimeout(400);
  expect(refreshes.count(), "no refresh while an input has focus").toBe(0);
  await expect(search).toHaveValue("half-typed");

  await page.getByRole("heading").first().click();
  await page.clock.runFor(31_000);
  await expect.poll(() => refreshes.count()).toBeGreaterThan(0);
  await expect(search).toHaveValue("half-typed"); // a refresh never wipes what was typed

  // A confirm dialog (role="alertdialog") also pauses it.
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  const capForm = page.locator("form", { has: page.locator('[name="maxFrontDeskDiscountPercent"]') });
  await capForm.getByRole("button").last().click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await page.locator("body").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const atDialog = refreshes.count();
  await page.clock.runFor(31_000);
  await page.waitForTimeout(400);
  expect(refreshes.count(), "no refresh while a confirm dialog is open").toBe(atDialog);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await page.context().close();

  // Super-Admin refreshes every 45 s, with the same pauses.
  const admin = await platformPage(browser);
  await admin.clock.install();
  await admin.goto("/super-admin/gyms");
  await admin.waitForLoadState("networkidle");
  const adminRefreshes = watchRefreshes(admin);
  await admin.clock.runFor(31_000);
  await admin.waitForTimeout(300);
  expect(adminRefreshes.count(), "45 s interval, not 30 s").toBe(0);
  await admin.clock.runFor(15_000);
  await expect.poll(() => adminRefreshes.count()).toBeGreaterThan(0);
  const q = admin.getByLabel("Search gym name or slug");
  await q.click();
  await q.pressSequentially("typing");
  const atTyping = adminRefreshes.count();
  await admin.clock.runFor(46_000);
  await admin.waitForTimeout(300);
  expect(adminRefreshes.count()).toBe(atTyping);
  await expect(q).toHaveValue("typing");
  await admin.context().close();
});

async function assertNoOverflow(page: Page, label: string) {
  await page.waitForLoadState("networkidle");
  const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(m.scroll, `${label}: horizontal overflow at 375 px`).toBeLessThanOrEqual(m.client + 1);
}

test("OPS-04 all five panels render at 375 px without horizontal overflow; the mobile drawer fits", async ({ browser }) => {
  test.setTimeout(150_000); // five sign-ins, one of them TOTP-gated
  const phone = { width: 375, height: 812 };

  const staff = await staffPage(browser, STAFF.BRANCH_MANAGER, phone);
  for (const path of ["/", "/members", "/payments", "/settings"]) {
    await staff.goto(path);
    await assertNoOverflow(staff, `staff ${path}`);
  }
  await staff.goto("/");
  await staff.getByRole("button", { name: "Open navigation" }).click();
  const drawer = staff.getByRole("dialog");
  await expect(drawer).toBeVisible();
  // The drawer slides in over 300 ms; once settled it must sit fully inside the screen.
  await expect.poll(async () => {
    const box = await drawer.boundingBox();
    return Boolean(box && box.x >= 0 && box.x + box.width <= phone.width + 1);
  }).toBe(true);
  await assertNoOverflow(staff, "staff drawer open");
  await staff.context().close();

  const kiosk = await staffPage(browser, STAFF.FRONT_DESK, phone);
  await kiosk.goto("/kiosk");
  await assertNoOverflow(kiosk, "kiosk");
  await kiosk.context().close();

  const trainer = await staffPage(browser, STAFF.TRAINER, phone);
  await trainer.goto("/trainer-portal");
  expect(new URL(trainer.url()).pathname).toBe("/trainer-portal");
  await assertNoOverflow(trainer, "trainer portal");
  await trainer.context().close();

  const memberCtx = await context(browser, phone);
  const member = await memberCtx.newPage();
  await member.goto(memberLink(await gym.anyActiveMemberId()));
  await member.waitForURL((u) => u.pathname === "/m");
  await assertNoOverflow(member, "member portal");
  await memberCtx.close();

  const admin = await platformPage(browser, phone);
  for (const path of ["/super-admin", "/super-admin/gyms", "/super-admin/demo"]) {
    await admin.goto(path);
    await assertNoOverflow(admin, `super-admin ${path}`);
  }
  await admin.context().close();
});

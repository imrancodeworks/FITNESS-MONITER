import { expect, test, type Browser, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { callAction, form, loadActions } from "./server-actions";
import { DEMO_PASSWORD, MatrixGym, MATRIX_GYM_ID, memberLink, platformAdminLogin, staffLogin, STAFF } from "./matrix-fixtures";
import { DEMO_E2E_ADMIN_EMAIL } from "./demo-admin";
import { SoftAuthenticator } from "../tests/helpers/soft-authenticator";
import { generateTotpCode, generateTotpSecret } from "../src/backend/totp";
import { encryptSecret } from "../src/backend/crypto";

loadEnvConfig(process.cwd());

/**
 * SEC-01…SEC-05: panel isolation, employee access, anti-escalation, session revocation and
 * Super-Admin passkeys / lock-outs, against the production build over real HTTP.
 * Server actions are called the way the browser calls them (e2e/server-actions.ts), so a
 * "forged payload" here is exactly what an attacker with a valid session could send.
 */

test.describe.configure({ mode: "serial" });

const BASE = `http://localhost:${process.env.PLAYWRIGHT_PORT || "8890"}`;
const gym = new MatrixGym();
const db = gym.db;
const actions = loadActions();
const staffAction = (name: string) => {
  const found = actions.find((a) => a.name === name && a.file.includes("actions/staff"));
  if (!found) throw new Error(`server action ${name} not in the build`);
  return found;
};
const startedAt = new Date();

/** Dedicated staff fixtures, so revoking sessions never disturbs the shared demo logins. */
const DESK = "sec.desk@aimrix.test";
const PEER = "sec.peer-manager@aimrix.test";
const ESCALATION = "UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT";

async function upsertStaff(email: string, role: "FRONT_DESK" | "BRANCH_MANAGER", name: string) {
  const home = await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { organizationId: true } });
  const password = await bcrypt.hash(DEMO_PASSWORD, 10);
  return db.user.upsert({
    where: { email },
    create: { email, name, role, gymId: MATRIX_GYM_ID, organizationId: home.organizationId, password, mustChangePassword: false },
    update: { name, role, gymId: MATRIX_GYM_ID, organizationId: home.organizationId, password, mustChangePassword: false, isActive: true, trainerId: null },
    select: { id: true },
  });
}
const userState = (email: string) => db.user.findUniqueOrThrow({ where: { email }, select: { id: true, role: true, isActive: true, password: true, sessionVersion: true, mustChangePassword: true } });

async function escalationRows(actorEmail: string) {
  const actor = await db.user.findUniqueOrThrow({ where: { email: actorEmail }, select: { id: true } });
  const rows = await db.auditLog.findMany({ where: { action: ESCALATION, userId: actor.id, createdAt: { gte: startedAt } }, orderBy: { createdAt: "asc" }, select: { gymId: true, details: true } });
  return rows.map((row): Record<string, unknown> => ({ gymId: row.gymId, ...(JSON.parse(row.details) as Record<string, unknown>) }));
}

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
  await staffLogin(page, email);
  return page;
}
async function sessionCookie(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "session");
  if (!cookie?.value) throw new Error("no staff session cookie");
  return cookie.value;
}
/** Where the page settled: Next finishes a render-time redirect on the client, after "load". */
async function pathOf(page: Page): Promise<string> {
  await page.waitForLoadState("networkidle");
  return new URL(page.url()).pathname;
}

test.beforeAll(async () => {
  await gym.capture();
  await gym.setTier("ENTERPRISE");
  await upsertStaff(DESK, "FRONT_DESK", "Security Desk Fixture");
  await upsertStaff(PEER, "BRANCH_MANAGER", "Security Peer Manager");
});
test.afterAll(async () => {
  await gym.restore();
  await db.user.updateMany({ where: { email: { in: [DESK, PEER] } }, data: { isActive: false } });
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
});

// ─── SEC-01 ─────────────────────────────────────────────────────────────────

test.describe("SEC-01 five-panel isolation", () => {
  test("gym sessions never open the Super-Admin panel, in any cookie slot", async ({ browser }) => {
    const owner = await signedIn(browser, STAFF.CHAIN_OWNER);
    await owner.goto("/super-admin");
    expect(await pathOf(owner)).toBe("/super-admin/login");
    for (const path of ["/super-admin/api/gyms", "/super-admin/api/audit", "/super-admin/api/passkeys"]) {
      const response = await owner.request.get(path, { failOnStatusCode: false, maxRedirects: 0 });
      expect(response.status(), path).toBe(401);
    }

    // The gym JWT copied into the platform cookie, and a token signed with the gym key but
    // dressed as a platform token (right issuer, audience, admin id): both are refused.
    const admin = await db.platformAdmin.findUniqueOrThrow({ where: { email: DEMO_E2E_ADMIN_EMAIL }, select: { id: true, sessionVersion: true } });
    const now = Math.floor(Date.now() / 1000);
    const lookalike = await new SignJWT({ adminId: admin.id, sv: admin.sessionVersion })
      .setProtectedHeader({ alg: "HS256" }).setIssuer("aimrix-platform").setAudience("super-admin").setSubject(admin.id)
      .setIssuedAt(now).setExpirationTime(now + 600).sign(new TextEncoder().encode(process.env.SESSION_SECRET!.trim()));
    for (const token of [await sessionCookie(owner), lookalike]) {
      await owner.context().addCookies([{ name: "platform_admin_session", value: token, domain: "localhost", path: "/super-admin" }]);
      await owner.goto("/super-admin/gyms");
      expect(await pathOf(owner)).toBe("/super-admin/login");
      const api = await owner.request.get("/super-admin/api/gyms", { failOnStatusCode: false, maxRedirects: 0 });
      expect(api.status()).toBe(401);
    }
    await owner.context().close();
  });

  test("Super-Admin unknown paths are 404 and the platform cookie never opens the gym app", async ({ page }) => {
    await platformAdminLogin(page, db);
    for (const path of ["/super-admin/definitely-not-a-page", "/super-admin/api/definitely-not-a-route"]) {
      const response = await page.request.get(path, { failOnStatusCode: false, maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
    }
    // Signed out, the same unknown path reveals nothing either: straight to sign-in.
    const anonymous = await fetch(`${BASE}/super-admin/definitely-not-a-page`, { redirect: "manual" });
    expect(anonymous.status).toBe(307);
    expect(anonymous.headers.get("location")).toContain("/super-admin/login");

    const platformToken = (await page.context().cookies()).find((c) => c.name === "platform_admin_session")!.value;
    await page.goto("/members");
    expect(await pathOf(page)).toBe("/login");
    await page.context().addCookies([{ name: "session", value: platformToken, url: BASE }]);
    await page.goto("/members");
    expect(await pathOf(page)).toBe("/login");
  });

  test("a member-app cookie cannot reach staff pages, routes or server actions", async ({ page }) => {
    await gym.setModule("member_app_otp", true);
    const member = await db.member.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, isArchived: false }, orderBy: { createdAt: "asc" }, select: { id: true } });
    await page.goto(memberLink(member.id));
    await expect(page).toHaveURL((url) => url.pathname.startsWith("/m"));
    const memberToken = (await page.context().cookies()).find((c) => c.name === "member_session")?.value;
    expect(memberToken, "member signed in").toBeTruthy();

    for (const path of ["/", "/members", "/staff", "/hq"]) {
      await page.goto(path);
      expect(await pathOf(page), path).toBe("/login");
    }
    const exportResponse = await page.request.get("/api/export/members", { failOnStatusCode: false, maxRedirects: 0 });
    expect(exportResponse.status()).toBe(307);
    expect(exportResponse.headers()["location"]).toContain("/login");
    const probe = `Member forged lead ${Date.now()}`;
    const createLead = actions.find((a) => a.name === "createLead")!;
    await callAction(page.request, createLead, [{}, form({ name: probe, phone: "9000077001", source: "WALK_IN" })], BASE);
    expect(await db.lead.count({ where: { name: probe } })).toBe(0);

    // The member token placed in the staff cookie slot is not a staff session.
    await page.context().addCookies([{ name: "session", value: memberToken!, url: BASE }]);
    await page.goto("/members");
    expect(await pathOf(page)).toBe("/login");
  });

  for (const email of [STAFF.BRANCH_MANAGER, STAFF.FRONT_DESK]) {
    test(`${email.split("@")[0]} is kept out of Chain HQ and cannot switch branches`, async ({ browser }) => {
      const page = await signedIn(browser, email);
      await page.goto("/hq");
      expect(await pathOf(page), "no hq.view").not.toBe("/hq");
      await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Chain HQ/ })).toHaveCount(0);
      const switchBranch = actions.find((a) => a.name === "switchBranch")!;
      await callAction(page.request, switchBranch, ["aimrix-tvm"], BASE);
      expect((await page.context().cookies()).some((c) => c.name === "active_gym")).toBe(false);
      expect(await db.auditLog.count({ where: { action: "BRANCH_SWITCHED", createdAt: { gte: startedAt }, user: { email } } })).toBe(0);
      await page.goto("/hq");
      expect(await pathOf(page)).not.toBe("/hq");
      await page.context().close();
    });
  }
});

// ─── SEC-02 ─────────────────────────────────────────────────────────────────

test.describe("SEC-02 dynamic employee access", () => {
  test("switches on /staff are audited and reach a signed-in front desk on the next page load", async ({ browser }) => {
    await gym.setModule("phone_masking", true);
    await db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: "role_permissions" } });
    // Its own member: a freshly seeded gym has no 10-digit numbers to mask.
    const member = await db.member.create({ data: { gymId: MATRIX_GYM_ID, memberId: `SEC02-${Date.now()}`, fullName: "Masked Phone Member", phoneNumber: `9${String(Date.now()).slice(-9)}` }, select: { id: true, phoneNumber: true } });
    const masked = `${member.phoneNumber!.slice(0, 2)}*** **${member.phoneNumber!.slice(7)}`;

    const desk = await signedIn(browser, DESK);
    const tokenBefore = await sessionCookie(desk);
    const blocked = async (path: string) => { await desk.goto(path); return await pathOf(desk) !== path; };
    expect(await blocked("/reports"), "finance.view is off by default").toBe(true);
    expect(await blocked("/reports/trainers"), "payroll.view is off by default").toBe(true);
    expect(await blocked("/trainers"), "pt.sell is on by default").toBe(false);
    await desk.goto(`/members/${member.id}`);
    await expect(desk.locator("main")).toContainText(masked);
    await expect(desk.locator("main")).not.toContainText(member.phoneNumber!);

    const manager = await signedIn(browser, STAFF.BRANCH_MANAGER);
    await manager.goto("/staff");
    const group = (label: string) => manager.getByRole("heading", { name: label, exact: true }).locator("xpath=..");
    const frontDesk = group("Front desk");
    const desired: Record<string, [RegExp, boolean]> = {
      "pt.sell": [/^Sell PT packages/, false], "pt.punch": [/^Log PT sessions/, true], "finance.view": [/^Money & reports/, true],
      "pt.manage": [/^Manage trainers/, true], "payroll.view": [/^Payroll \(view\)/, true], "devices.manage": [/^Biometric devices/, true],
      "phones.view": [/^See full phone numbers/, true],
    };
    for (const [name, on] of Object.values(desired)) await frontDesk.getByRole("switch", { name }).setChecked(on);
    await frontDesk.getByRole("button", { name: "Save access" }).click();
    await expect(frontDesk.getByRole("status")).toContainText("Employee access saved");

    const change = await db.auditLog.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, action: "STAFF_ROLE_PERMISSIONS_CHANGED", createdAt: { gte: startedAt } }, orderBy: { createdAt: "desc" }, select: { afterJson: true, actorRole: true } });
    expect(change.actorRole).toBe("BRANCH_MANAGER");
    expect(change.afterJson).toEqual({ role: "FRONT_DESK", ...Object.fromEntries(Object.entries(desired).map(([cap, [, on]]) => [cap, on])) });

    // Same browser, same cookie, no sign-in: the very next page load uses the new access.
    expect(await blocked("/reports")).toBe(false);
    expect(await blocked("/reports/trainers")).toBe(false);
    expect(await blocked("/trainers"), "pt.sell switched off").toBe(true);
    await desk.goto(`/members/${member.id}`);
    await expect(desk.locator("main")).toContainText(member.phoneNumber!);
    await expect(desk.locator("main")).not.toContainText(masked);
    expect(await sessionCookie(desk), "no re-login happened").toBe(tokenBefore);

    // Trainer: phones.view (the trainer portal shows no phone numbers, so the stored grant is checked).
    const trainer = group("Trainer");
    await trainer.getByRole("switch", { name: /^See full phone numbers/ }).setChecked(true);
    await trainer.getByRole("button", { name: "Save access" }).click();
    await expect(trainer.getByRole("status")).toContainText("Employee access saved");
    const stored = JSON.parse((await db.setting.findUniqueOrThrow({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: "role_permissions" } } })).value);
    expect(stored.TRAINER).toEqual({ "phones.view": true });
    await db.member.update({ where: { id: member.id }, data: { isArchived: true } });

    // And back off: revocation is just as immediate.
    await manager.reload();
    await group("Front desk").getByRole("switch", { name: /^Money & reports/ }).setChecked(false);
    await group("Front desk").getByRole("button", { name: "Save access" }).click();
    await expect(group("Front desk").getByRole("status")).toContainText("Employee access saved");
    expect(await blocked("/reports")).toBe(true);
    await desk.context().close();
    await manager.context().close();
  });
});

// ─── SEC-03 ─────────────────────────────────────────────────────────────────

test.describe("SEC-03 anti-escalation and role hierarchy", () => {
  let manager: Page;
  test.beforeAll(async ({ browser }) => {
    await db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: "role_permissions" } });
    manager = await signedIn(browser, STAFF.BRANCH_MANAGER);
  });
  test.afterAll(async () => { await manager.context().close(); });

  const allOff = { "pt.sell": false, "pt.punch": false, "finance.view": false, "pt.manage": false, "payroll.view": false, "devices.manage": false, "phones.view": false };

  test("forged employee-access payloads cannot grant admin-only capabilities or touch higher roles", async () => {
    const save = staffAction("saveRolePermissions");
    const attempts: Array<[string, Record<string, boolean>, string]> = [
      ...["settings.manage", "staff.manage", "branch.switch", "hq.view"].map((cap): [string, Record<string, boolean>, string] => ["FRONT_DESK", { ...allOff, [cap]: true }, "capability_not_configurable"]),
      ["TRAINER", { "phones.view": false, "desk.operate": true }, "capability_not_configurable"],
      ["BRANCH_MANAGER", { "hq.view": true }, "role_not_configurable"],
      ["CHAIN_OWNER", { "pt.sell": true }, "role_not_configurable"],
      ["SUPER_ADMIN", {}, "role_not_configurable"],
    ];
    for (const [role, values] of attempts) await callAction(manager.request, save, [role, values], BASE);

    expect(await db.setting.count({ where: { gymId: MATRIX_GYM_ID, key: "role_permissions" } }), "nothing was stored").toBe(0);
    const logged = await escalationRows(STAFF.BRANCH_MANAGER);
    for (const [role, values, reason] of attempts) {
      const configurable = role === "TRAINER" ? ["phones.view"] : Object.keys(allOff);
      const extra = Object.keys(values).filter((key) => !configurable.includes(key));
      expect(logged, `${role} ${JSON.stringify(values)}`).toContainEqual(expect.objectContaining({
        gymId: MATRIX_GYM_ID, kind: "role_permissions", reason, role, ...(reason === "capability_not_configurable" ? { attempted: extra } : {}),
      }));
    }
    // The desk role still has only its defaults.
    const desk = await signedIn(manager.context().browser()!, DESK);
    for (const path of ["/settings", "/staff", "/hq", "/reports"]) { await desk.goto(path); expect(await pathOf(desk), path).not.toBe(path); }
    await desk.context().close();
  });

  test("a manager cannot edit, reset or deactivate the owner, a peer manager or themselves, nor grant a higher role", async () => {
    const owner = await userState(STAFF.CHAIN_OWNER);
    const peer = await userState(PEER);
    const self = await userState(STAFF.BRANCH_MANAGER);
    const desk = await userState(DESK);
    const before = await Promise.all([STAFF.CHAIN_OWNER, PEER, STAFF.BRANCH_MANAGER, DESK].map(userState));

    for (const target of [owner, peer, self]) {
      await callAction(manager.request, staffAction("updateStaff"), [target.id, {}, form({ role: "FRONT_DESK", trainerId: "" })], BASE);
      await callAction(manager.request, staffAction("resetStaffPassword"), [target.id], BASE);
      await callAction(manager.request, staffAction("setStaffActive"), [target.id, false], BASE);
    }
    for (const role of ["BRANCH_MANAGER", "CHAIN_OWNER", "SUPER_ADMIN"]) {
      await callAction(manager.request, staffAction("updateStaff"), [desk.id, {}, form({ role, trainerId: "" })], BASE);
    }
    const sneaky = `sec.sneaky-${Date.now()}@aimrix.test`;
    await callAction(manager.request, staffAction("createStaff"), [{}, form({ name: "Sneaky Manager", email: sneaky, role: "BRANCH_MANAGER", trainerId: "" })], BASE);

    expect(await Promise.all([STAFF.CHAIN_OWNER, PEER, STAFF.BRANCH_MANAGER, DESK].map(userState)), "no account changed").toEqual(before);
    expect(await db.user.count({ where: { email: sneaky } })).toBe(0);

    const logged = await escalationRows(STAFF.BRANCH_MANAGER);
    for (const [target, reason] of [[owner, "role_not_below_actor"], [peer, "role_not_below_actor"], [self, "self"]] as const) {
      for (const operation of ["updateStaff", "resetStaffPassword", "deactivateStaff"]) {
        expect(logged, `${operation} ${target.role} ${reason}`).toContainEqual(expect.objectContaining({ kind: "staff_target", operation, reason, targetUserId: target.id }));
      }
    }
    for (const attemptedRole of ["BRANCH_MANAGER", "CHAIN_OWNER", "SUPER_ADMIN"]) {
      expect(logged).toContainEqual(expect.objectContaining({ kind: "grant_role", operation: "updateStaff", targetUserId: desk.id, attemptedRole }));
    }
    expect(logged).toContainEqual(expect.objectContaining({ kind: "grant_role", operation: "createStaff", attemptedRole: "BRANCH_MANAGER" }));
  });

  test("a staff member of another branch is answered like an unknown id and leaks nothing", async () => {
    const foreign = await db.user.findFirstOrThrow({ where: { gymId: "aimrix-tvm" }, select: { id: true, role: true, sessionVersion: true, isActive: true } });
    await callAction(manager.request, staffAction("resetStaffPassword"), [foreign.id], BASE);
    expect(await db.user.findUniqueOrThrow({ where: { id: foreign.id }, select: { id: true, role: true, sessionVersion: true, isActive: true } })).toEqual(foreign);
    const row = (await escalationRows(STAFF.BRANCH_MANAGER)).filter((r) => r.reason === "other_branch").pop();
    expect(row).toEqual({ gymId: MATRIX_GYM_ID, kind: "staff_target", operation: "resetStaffPassword", reason: "other_branch" });
  });

  test("a corrupted role_permissions row falls back to the built-in role defaults", async ({ browser }) => {
    const desk = await signedIn(browser, DESK);
    const owner = await signedIn(browser, STAFF.BRANCH_MANAGER);
    const corrupt = [
      "{not json",
      "[]",
      JSON.stringify({ FRONT_DESK: { "settings.manage": true, "staff.manage": true, "hq.view": true, "branch.switch": true, "finance.view": "yes" }, BRANCH_MANAGER: { "hq.view": true }, TRAINER: { "desk.operate": true } }),
    ];
    for (const value of corrupt) {
      await db.setting.upsert({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: "role_permissions" } }, create: { gymId: MATRIX_GYM_ID, key: "role_permissions", value }, update: { value } });
      for (const path of ["/settings", "/staff", "/hq", "/reports"]) { await desk.goto(path); expect(await pathOf(desk), `${value} ${path}`).not.toBe(path); }
      for (const path of ["/members", "/trainers"]) { await desk.goto(path); expect(await pathOf(desk), `${value} ${path}`).toBe(path); }
      await owner.goto("/hq");
      expect(await pathOf(owner)).not.toBe("/hq");
      await owner.goto("/staff");
      await expect(owner.getByRole("heading", { name: "Employee access" })).toBeVisible();
    }
    await db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: "role_permissions" } });
    await desk.context().close();
    await owner.context().close();
  });
});

// ─── SEC-04 ─────────────────────────────────────────────────────────────────

test.describe("SEC-04 session version invalidation", () => {
  const changes: Array<{ name: string; run: (manager: Page, deskId: string) => Promise<unknown> }> = [
    { name: "role change", run: (m, id) => callAction(m.request, staffAction("updateStaff"), [id, {}, form({ role: "TRAINER", trainerId: "" })], BASE) },
    { name: "password reset", run: (m, id) => callAction(m.request, staffAction("resetStaffPassword"), [id], BASE) },
    { name: "deactivation", run: (m, id) => callAction(m.request, staffAction("setStaffActive"), [id, false], BASE) },
  ];

  for (const change of changes) {
    test(`${change.name}: the open session is rejected and signed out on its next request`, async ({ browser }) => {
      await upsertStaff(DESK, "FRONT_DESK", "Security Desk Fixture");
      const desk = await signedIn(browser, DESK);
      await desk.goto("/members");
      expect(await pathOf(desk)).toBe("/members");
      const oldToken = await sessionCookie(desk);
      const before = await userState(DESK);

      const manager = await signedIn(browser, STAFF.BRANCH_MANAGER);
      await change.run(manager, before.id);
      const after = await userState(DESK);
      expect(after.sessionVersion, "sessionVersion bumped").toBe(before.sessionVersion + 1);

      // Next request from the open browser: signed out and sent to sign-in, cookie cleared.
      await desk.goto("/members");
      expect(await pathOf(desk)).toBe("/login");
      expect((await desk.context().cookies()).find((c) => c.name === "session")?.value ?? "").toBe("");

      // The captured old token is dead everywhere: pages, routes, server actions.
      const withOld = { cookie: `session=${oldToken}` };
      const page = await fetch(`${BASE}/members`, { headers: withOld, redirect: "manual" });
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toContain("/logout");
      const route = await fetch(`${BASE}/api/export/members`, { headers: withOld, redirect: "manual" });
      expect(route.status).toBe(401);
      const probe = `Revoked session lead ${Date.now()}`;
      await desk.context().addCookies([{ name: "session", value: oldToken, url: BASE }]);
      await callAction(desk.request, actions.find((a) => a.name === "createLead")!, [{}, form({ name: probe, phone: "9000077002", source: "WALK_IN" })], BASE);
      expect(await db.lead.count({ where: { name: probe } })).toBe(0);
      await desk.context().close();
      await manager.context().close();
    });
  }
});

// ─── SEC-05 ─────────────────────────────────────────────────────────────────

const RP_ID = process.env.WEBAUTHN_RP_ID?.trim() || "localhost";
const RP_ORIGIN = process.env.WEBAUTHN_ORIGIN?.trim() || process.env.APP_BASE_URL?.trim() || "http://localhost:3060";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const ipBase = 100 + Math.floor(Math.random() * 100);
let ipSeq = 0;

/** Minimal cookie-keeping HTTP client for the Super-Admin JSON API (one client = one browser, one IP). */
class PlatformClient {
  readonly cookies = new Map<string, string>();
  readonly ip = `198.18.${ipBase}.${++ipSeq}`;
  static readonly ips: string[] = [];
  constructor() { PlatformClient.ips.push(this.ip); }
  async send(method: string, path: string, body?: unknown, options: { origin?: string | null; cookies?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { "x-forwarded-for": this.ip, "content-type": "application/json" };
    const origin = options.origin === undefined ? BASE : options.origin;
    if (origin) headers.origin = origin;
    const jar = { ...Object.fromEntries(this.cookies), ...(options.cookies ?? {}) };
    if (Object.keys(jar).length) headers.cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
    const response = await fetch(new URL(path, BASE), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const raw of response.headers.getSetCookie()) {
      const [pair, ...attributes] = raw.split(";").map((part) => part.trim());
      const name = pair!.slice(0, pair!.indexOf("="));
      const value = pair!.slice(pair!.indexOf("=") + 1);
      const expired = !value || attributes.some((a) => /^max-age=0$/i.test(a) || (/^expires=/i.test(a) && Date.parse(a.slice(8)) < Date.now()));
      if (expired) this.cookies.delete(name); else this.cookies.set(name, value);
    }
    const text = await response.text();
    let json: { ok?: boolean; error?: string; options?: { challenge: string }; passkey?: { id: string }; passkeys?: Array<{ id: string }> } = {};
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, json, headers: response.headers };
  }
}

test.describe("SEC-05 Super-Admin passkeys, step-up and lock-outs", () => {
  const run = randomBytes(4).toString("hex");
  const password = `Sec05-${run}-Str0ng!pass`;
  const admins: Array<{ id: string; email: string; totp: string }> = [];
  const device = new SoftAuthenticator(RP_ORIGIN, RP_ID);
  // With TRUSTED_PROXY_HOPS=0 (CI) no client address is visible, so every client shares the "unknown" IP bucket.
  const sharedIpKey = `platform:login:ip:${sha256("unknown")}`;
  const sharedOptionsKey = `platform:passkey:options:${sha256("unknown")}`;
  const clearAccount = (email: string) => db.rateLimit.deleteMany({ where: { key: { in: [`platform:login:account:${sha256(email)}`, sharedIpKey, sharedOptionsKey] } } });
  const totpNow = (secret: string) => generateTotpCode(secret, Math.floor(Date.now() / 30_000));

  test.beforeAll(async () => {
    for (const tag of ["main", "other"]) {
      const totp = generateTotpSecret();
      const created = await db.platformAdmin.create({ data: { email: `sec05-${tag}-${run}@aimrix.test`, name: `SEC-05 ${tag}`, passwordHash: await bcrypt.hash(password, 10), totpSecretEncrypted: encryptSecret(totp), totpEnabled: true }, select: { id: true, email: true } });
      admins.push({ ...created, totp });
    }
  });
  test.afterAll(async () => {
    // Platform audit rows are append-only, so the operators are deactivated rather than deleted.
    const ids = admins.map((a) => a.id);
    await db.platformAdminPasskey.deleteMany({ where: { adminId: { in: ids } } });
    await db.platformAdmin.updateMany({ where: { id: { in: ids } }, data: { isActive: false } });
    const keys = [sharedIpKey, sharedOptionsKey, ...admins.map((a) => `platform:login:account:${sha256(a.email)}`), ...admins.map((a) => `platform:stepup:${a.id}`),
      ...PlatformClient.ips.flatMap((ip) => [`platform:login:ip:${sha256(ip)}`, `platform:passkey:options:${sha256(ip)}`])];
    await db.rateLimit.deleteMany({ where: { key: { in: keys } } });
  });

  async function totpLogin(email: string, secret: string) {
    const client = new PlatformClient();
    return { client, response: await client.send("POST", "/super-admin/api/login", { email, password, code: totpNow(secret) }) };
  }
  async function passkeyLogin(email: string, authenticator = device, client = new PlatformClient()) {
    const options = await client.send("POST", "/super-admin/api/login/options");
    expect(options.status).toBe(200);
    const challengeCookie = client.cookies.get("platform_passkey_challenge")!;
    const assertion = authenticator.assert(options.json.options!.challenge);
    const response = await client.send("POST", "/super-admin/api/login", { email, password, assertion });
    return { client, response, assertion, challengeCookie };
  }

  test("password + authenticator code before enrolment; adding a passkey needs the password again", async () => {
    const [main] = admins;
    const { client, response } = await totpLogin(main!.email, main!.totp);
    expect(response.status).toBe(200);
    expect(client.cookies.has("platform_admin_session")).toBe(true);

    expect((await client.send("POST", "/super-admin/api/passkeys", {})).status, "no password").toBe(400);
    expect((await client.send("POST", "/super-admin/api/passkeys", { password: "wrong-password" })).status, "wrong password").toBe(401);
    const options = await client.send("POST", "/super-admin/api/passkeys", { password });
    expect(options.status).toBe(200);
    const registerCookie = client.cookies.get("platform_passkey_challenge")!;
    const registration = device.register(options.json.options!.challenge);
    const verified = await client.send("POST", "/super-admin/api/passkeys/verify", { label: "SEC-05 phone", response: registration });
    expect(verified.status).toBe(200);
    expect(await db.platformAuditLog.count({ where: { adminId: main!.id, action: "PLATFORM_ADMIN_PASSKEY_ADDED" } })).toBe(1);

    // Replaying the finished enrolment (same response, same challenge cookie) is refused.
    const replay = await client.send("POST", "/super-admin/api/passkeys/verify", { label: "replay", response: registration }, { cookies: { platform_passkey_challenge: registerCookie } });
    expect(replay.status).toBe(400);
    expect(await db.platformAdminPasskey.count({ where: { adminId: main!.id } })).toBe(1);
  });

  test("once a passkey exists the authenticator code alone is refused (no SUPER_ADMIN_TOTP_FALLBACK)", async () => {
    test.skip(process.env.SUPER_ADMIN_TOTP_FALLBACK?.trim().toLowerCase() === "true", "break-glass fallback is switched on for this server");
    const [main] = admins;
    await clearAccount(main!.email);
    const { response } = await totpLogin(main!.email, main!.totp);
    expect(response.status).toBe(401);
    await clearAccount(main!.email);
    const { client, response: passkey } = await passkeyLogin(main!.email);
    expect(passkey.status).toBe(200);
    expect((await client.send("GET", "/super-admin/api/passkeys")).status).toBe(200);
    const success = await db.platformAuditLog.findFirstOrThrow({ where: { adminId: main!.id, action: "PLATFORM_ADMIN_LOGIN_SUCCESS" }, orderBy: { createdAt: "desc" }, select: { afterJson: true } });
    expect(success.afterJson).toEqual({ method: "passkey" });
  });

  test("replayed, cross-origin, wrong-operator, expired and forged passkey sign-ins all fail", async () => {
    const [main, other] = admins;
    await clearAccount(main!.email);
    const { response, assertion, challengeCookie } = await passkeyLogin(main!.email);
    expect(response.status).toBe(200);

    const attempts: Array<[string, () => Promise<{ status: number }>]> = [
      ["replay of a used assertion + challenge", () => new PlatformClient().send("POST", "/super-admin/api/login", { email: main!.email, password, assertion }, { cookies: { platform_passkey_challenge: challengeCookie } })],
      ["assertion made for another website", async () => (await passkeyLogin(main!.email, Object.assign(Object.create(Object.getPrototypeOf(device)), device, { origin: "https://evil.example" }))).response],
      ["another operator's passkey", async () => (await passkeyLogin(other!.email)).response],
      ["challenge cookie older than 5 minutes", async () => {
        const client = new PlatformClient();
        const issued = Math.floor(Date.now() / 1000) - 6 * 60;
        const ch = randomBytes(32).toString("base64url");
        const expired = await new SignJWT({ ch, p: "login", a: "" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(issued).setExpirationTime(issued + 5 * 60)
          .sign(new TextEncoder().encode(`${process.env.PLATFORM_ADMIN_SECRET!.trim()}:passkey-challenge`));
        return client.send("POST", "/super-admin/api/login", { email: main!.email, password, assertion: device.assert(ch) }, { cookies: { platform_passkey_challenge: expired } });
      }],
      ["challenge cookie signed with another key", async () => {
        const ch = randomBytes(32).toString("base64url");
        const forged = await new SignJWT({ ch, p: "login", a: "" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("5m").sign(new TextEncoder().encode("attacker-chosen-key-attacker-chosen-key"));
        return new PlatformClient().send("POST", "/super-admin/api/login", { email: main!.email, password, assertion: device.assert(ch) }, { cookies: { platform_passkey_challenge: forged } });
      }],
      ["registration challenge used to sign in", async () => {
        const ch = randomBytes(32).toString("base64url");
        const wrongPurpose = await new SignJWT({ ch, p: "register", a: main!.id }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("5m")
          .sign(new TextEncoder().encode(`${process.env.PLATFORM_ADMIN_SECRET!.trim()}:passkey-challenge`));
        return new PlatformClient().send("POST", "/super-admin/api/login", { email: main!.email, password, assertion: device.assert(ch) }, { cookies: { platform_passkey_challenge: wrongPurpose } });
      }],
    ];
    for (const [name, attempt] of attempts) {
      await clearAccount(main!.email);
      await clearAccount(other!.email);
      const result = await attempt();
      expect(result.status, name).toBe(401);
    }
  });

  test("passkeys are capped at 10, also when enrolments race, and removal needs the password", async () => {
    const [main, other] = admins;
    await clearAccount(main!.email);
    const { client } = await passkeyLogin(main!.email);
    const filler = (adminId: string, n: number) => ({ adminId, credentialId: randomBytes(24).toString("base64url"), publicKey: Buffer.alloc(77, n), counter: BigInt(0), deviceLabel: `SEC-05 filler ${n}` });
    await db.platformAdminPasskey.createMany({ data: Array.from({ length: 9 }, (_, n) => filler(main!.id, n)) });
    const full = await client.send("POST", "/super-admin/api/passkeys", { password });
    expect(full.status).toBe(400);
    expect(full.json.error).toMatch(/limit 10/);

    // Start an enrolment at 9, let another one land first: the verify step re-checks the cap.
    const spare = await db.platformAdminPasskey.findFirstOrThrow({ where: { adminId: main!.id, deviceLabel: { startsWith: "SEC-05 filler" } } });
    await db.platformAdminPasskey.delete({ where: { id: spare.id } });
    const started = await client.send("POST", "/super-admin/api/passkeys", { password });
    expect(started.status).toBe(200);
    await db.platformAdminPasskey.create({ data: filler(main!.id, 42) });
    const late = await client.send("POST", "/super-admin/api/passkeys/verify", { label: "Eleventh", response: new SoftAuthenticator(RP_ORIGIN, RP_ID).register(started.json.options!.challenge) });
    expect(late.status).toBe(400);
    expect(late.json.error).toMatch(/limit 10/);
    expect(await db.platformAdminPasskey.count({ where: { adminId: main!.id } })).toBe(10);

    // Removal: password required, never another operator's passkey.
    const othersKey = await db.platformAdminPasskey.create({ data: filler(other!.id, 7), select: { id: true } });
    const mine = await db.platformAdminPasskey.findFirstOrThrow({ where: { adminId: main!.id, deviceLabel: "SEC-05 filler 42" }, select: { id: true } });
    expect((await client.send("DELETE", `/super-admin/api/passkeys/${mine.id}`, {})).status).toBe(400);
    expect((await client.send("DELETE", `/super-admin/api/passkeys/${mine.id}`, { password: "wrong-password" })).status).toBe(401);
    expect((await client.send("DELETE", `/super-admin/api/passkeys/${othersKey.id}`, { password })).status).toBe(404);
    expect(await db.platformAdminPasskey.count({ where: { id: othersKey.id } })).toBe(1);
    expect((await client.send("DELETE", `/super-admin/api/passkeys/${mine.id}`, { password })).status).toBe(200);
    expect(await db.platformAuditLog.count({ where: { adminId: main!.id, action: "PLATFORM_ADMIN_PASSKEY_REMOVED" } })).toBe(1);

    // Step-up guessing locks out (5 tries / 15 min), after which even the right password waits.
    let status = 0;
    for (let i = 0; i < 6 && status !== 429; i += 1) status = (await client.send("POST", "/super-admin/api/passkeys", { password: `guess-${i}` })).status;
    expect(status).toBe(429);
    expect((await client.send("POST", "/super-admin/api/passkeys", { password })).status).toBe(429);
  });

  test("the 21st passkey challenge from one address in 15 minutes is refused with 429", async () => {
    await db.rateLimit.deleteMany({ where: { key: sharedOptionsKey } });
    const flood = new PlatformClient();
    for (let i = 1; i <= 20; i += 1) expect((await flood.send("POST", "/super-admin/api/login/options")).status, `request ${i}`).toBe(200);
    const blocked = await flood.send("POST", "/super-admin/api/login/options");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("900");
    // With no trusted proxy there is only one shared address, so there is no "other" one to check.
    if (process.env.TRUSTED_PROXY_HOPS?.trim() !== "0") expect((await new PlatformClient().send("POST", "/super-admin/api/login/options")).status, "other addresses unaffected").toBe(200);
  });

  test("cross-origin and origin-less POSTs to the Super-Admin API are refused with 403", async () => {
    const [main] = admins;
    await clearAccount(main!.email);
    const { client } = await passkeyLogin(main!.email);
    const targets: Array<[string, string, unknown]> = [
      ["POST", "/super-admin/api/login", { email: main!.email, password, code: "000000" }],
      ["POST", "/super-admin/api/login/options", undefined],
      ["POST", "/super-admin/api/passkeys", { password }],
      ["POST", "/super-admin/api/passkeys/verify", { label: "x", response: {} }],
      ["DELETE", `/super-admin/api/passkeys/${randomUUID()}`, { password }],
      ["POST", "/super-admin/api/logout", undefined],
    ];
    for (const origin of ["https://evil.example", "http://localhost.evil.example", null]) {
      for (const [method, path, body] of targets) {
        const response = await client.send(method, path, body, { origin });
        expect(response.status, `${method} ${path} from ${origin ?? "no origin"}`).toBe(403);
      }
    }
    // Still signed in: the refused logout did nothing.
    expect((await client.send("GET", "/super-admin/api/passkeys")).status).toBe(200);
  });
});

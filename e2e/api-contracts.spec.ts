import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { MATRIX_GYM_ID, platformAdminLogin, STAFF, staffLogin } from "./matrix-fixtures";

/**
 * HTTP-level contract probes against the running server: a request that is valid
 * except for one unknown field must be refused with 400 by every JSON route
 * handler, before any business logic runs. Valid controls prove the refusal is
 * caused by the unknown field, not by something else.
 */

const EXTRA = { __unexpected: "x" };
const fakeCredential = { id: "AAAA", rawId: "AAAA", type: "public-key", response: {}, clientExtensionResults: {} };

test.describe("Public and member JSON routes", () => {
  const cases: Array<{ path: string; valid: Record<string, unknown> }> = [
    { path: "/api/kiosk/scan", valid: { session: "s".repeat(20), identifier: "A1-001" } },
    { path: "/api/webauthn/auth/options", valid: { gymId: MATRIX_GYM_ID } },
    { path: "/api/webauthn/auth/verify", valid: { gymId: MATRIX_GYM_ID, challenge: "c".repeat(32), response: fakeCredential } },
    { path: "/api/webauthn/register/options", valid: { memberId: "m-1", gymId: MATRIX_GYM_ID } },
    { path: "/api/webauthn/register/verify", valid: { memberId: "m-1", gymId: MATRIX_GYM_ID, challenge: "c".repeat(32), response: fakeCredential } },
  ];
  for (const { path, valid } of cases) {
    test(`${path} refuses unknown fields`, async ({ request }) => {
      const refused = await request.post(path, { data: { ...valid, ...EXTRA } });
      expect(refused.status(), `${path} with an unknown field`).toBe(400);
      const rejection = await refused.text();
      const control = await request.post(path, { data: valid });
      // Past validation, the route may still refuse the fake data (e.g. 400 "Challenge expired" when
      // another project has switched the gym onto a plan with fingerprint check-in) - but not with the
      // same schema rejection the unknown field got.
      expect(control.status(), `${path} valid body must get past validation`).not.toBe(422);
      if (control.status() === 400) expect(await control.text(), `${path} valid body must get past validation`).not.toBe(rejection);
    });
  }
});

test("staff route /api/kiosk/pass refuses unknown fields", async ({ page }) => {
  await staffLogin(page, STAFF.BRANCH_MANAGER);
  const refused = await page.request.post("/api/kiosk/pass", { data: { pass: "p".repeat(20), ...EXTRA } });
  expect(refused.status()).toBe(400);
  const control = await page.request.post("/api/kiosk/pass", { data: { pass: "p".repeat(20) } });
  expect(control.status()).not.toBe(400);
});

test("Super-Admin JSON routes refuse unknown fields", async ({ page, baseURL }) => {
  const db = new PrismaClient();
  try {
    const headers = { origin: baseURL!, "content-type": "application/json" };
    // Sign-in itself (no session needed).
    const login = await page.request.post("/super-admin/api/login", { headers, data: { email: "x@example.com", password: "x", code: "123456", ...EXTRA } });
    expect(login.status()).toBe(400);

    await platformAdminLogin(page, db);
    const probes: Array<[string, Record<string, unknown>]> = [
      ["/super-admin/api/plans/STARTER", { reset: true }],
      ["/super-admin/api/demo/tier", { planTier: "STARTER" }],
      ["/super-admin/api/demo/reset", { confirm: true }],
      ["/super-admin/api/demo/launch", { role: "FRONT_DESK" }],
      ["/super-admin/api/passkeys", { password: "not-the-password" }],
      // Valid in every other respect (never sent without the extra field, so nothing is created or changed).
      ["/super-admin/api/gyms", { name: "Probe Gym", slug: "contract-probe-gym", ownerEmail: "probe@example.com", ownerName: "Probe Owner", password: "probe-password-1234", planTier: "STARTER", status: "TRIAL", endsOn: "2027-01-31" }],
      [`/super-admin/api/gyms/${MATRIX_GYM_ID}`, { action: "tier", planTier: "ENTERPRISE" }],
    ];
    for (const [path, body] of probes) {
      const response = await page.request.post(path, { headers, data: { ...body, ...EXTRA } });
      expect(response.status(), `${path} with an unknown field`).toBe(400);
    }
  } finally {
    await db.$disconnect();
  }
});

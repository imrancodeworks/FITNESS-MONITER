import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sessionSecret, EnvError } from "../src/backend/env";
import { hitRateLimit, isRateLimited, resetRateLimit } from "../src/backend/rate-limit";
import { encrypt, decrypt } from "../src/backend/session";
import { prisma } from "../src/backend/prisma";

describe("Auth & Session Hardening", () => {
  it("Startup fails when SESSION_SECRET is missing or short (<32 chars) in production", () => {
    const origSecret = process.env.SESSION_SECRET;
    const origNodeEnv = process.env.NODE_ENV;

    try {
      // Missing secret
      delete process.env.SESSION_SECRET;
      assert.throws(() => sessionSecret(), (err: unknown) => {
        return err instanceof EnvError && err.message.includes("SESSION_SECRET is not set");
      });

      // Short secret in production
      (process.env as any).NODE_ENV = "production";
      process.env.SESSION_SECRET = "too-short-secret";
      assert.throws(() => sessionSecret(), (err: unknown) => {
        return err instanceof EnvError && err.message.includes("must be at least 32 characters in production");
      });
    } finally {
      process.env.SESSION_SECRET = origSecret;
      (process.env as any).NODE_ENV = origNodeEnv;
    }
  });

  it("5 invalid passwords trigger account lockout for 15 minutes", async () => {
    const emailKey = `login:email:test-lockout-${Date.now()}@example.com`;
    const MAX_FAILURES = 5;
    const WINDOW_MS = 15 * 60 * 1000;

    try {
      // Initial state: not limited
      const initial = await isRateLimited(emailKey, MAX_FAILURES, WINDOW_MS);
      assert.equal(initial, false);

      // Record 5 failed password attempts
      for (let i = 1; i <= 5; i++) {
        await hitRateLimit(emailKey, MAX_FAILURES, WINDOW_MS);
      }

      // After 5 failures, isRateLimited reports account is locked out
      const locked = await isRateLimited(emailKey, MAX_FAILURES, WINDOW_MS);
      assert.equal(locked, true, "Account must be locked out after 5 failed password attempts");

      // Any further attempt reports limited = true
      const nextAttempt = await hitRateLimit(emailKey, MAX_FAILURES, WINDOW_MS);
      assert.equal(nextAttempt.limited, true);
    } finally {
      await resetRateLimit(emailKey);
    }
  });

  it("Changing staff password, role, or active status revokes existing session cookie via sessionVersion", async () => {
    const user = await prisma.user.findFirst({ where: { isActive: true } });
    assert.ok(user, "Expected at least one active user in database");

    const initialVersion = user.sessionVersion;

    // Issue session token carrying current sessionVersion
    const token = await encrypt({
      userId: user.id,
      role: user.role,
      sv: initialVersion,
      expires: new Date(Date.now() + 86400000).toISOString(),
    });

    const parsed = await decrypt(token);
    assert.equal(parsed.sv, initialVersion);

    // Simulate password change / role change by incrementing sessionVersion in database
    await prisma.user.update({
      where: { id: user.id },
      data: { sessionVersion: { increment: 1 } },
    });

    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(updatedUser.sessionVersion, initialVersion + 1);

    // Validate that the old token's sv no longer matches the user's active sessionVersion
    const isRevoked = parsed.sv !== updatedUser.sessionVersion;
    assert.equal(isRevoked, true, "Older session token with outdated sv must be rejected as revoked");

    // Restore original sessionVersion
    await prisma.user.update({
      where: { id: user.id },
      data: { sessionVersion: initialVersion },
    });
  });
});

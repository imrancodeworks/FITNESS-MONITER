import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());
import { generateTotpCode, generateTotpSecret, verifyTotp, totpAuthUri } from '../src/backend/totp';
import { encryptSecret, decryptSecret } from '../src/backend/crypto';
import { platformPerimeterAllows } from '../src/backend/platform-perimeter';
import { platformAdminSecret, EnvError } from '../src/backend/env';
import { createPlatformToken, verifyPlatformToken, platformCookieOptions } from '../src/backend/platform-session';

describe('Super-admin security primitives', () => {
  it('implements RFC 6238 six-digit SHA-1 vectors and one-step tolerance', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    assert.equal(generateTotpCode(secret, 1), '287082');
    assert.equal(verifyTotp(secret, '287082', new Date(59_000)), 1);
    assert.equal(verifyTotp(secret, '000000', new Date(59_000)), null);
    assert.match(totpAuthUri(secret, 'ops@example.com'), /^otpauth:\/\/totp\//);
    assert.equal(generateTotpSecret().length, 32);
  });

  it('encrypts bootstrap TOTP secrets at rest', () => {
    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret);
    assert.notEqual(encrypted, secret);
    assert.equal(decryptSecret(encrypted), secret);
  });

  it('fails closed on IP and shared-header perimeter mismatches', () => {
    const priorIps = process.env.SUPER_ADMIN_ALLOWED_IPS;
    const priorHeader = process.env.SUPER_ADMIN_ACCESS_HEADER;
    const priorHops = process.env.TRUSTED_PROXY_HOPS;
    try {
      process.env.TRUSTED_PROXY_HOPS = '1';
      process.env.SUPER_ADMIN_ALLOWED_IPS = '203.0.113.7';
      process.env.SUPER_ADMIN_ACCESS_HEADER = 'x-platform-edge:topsecret';
      assert.equal(platformPerimeterAllows(new Headers({ 'x-forwarded-for': '203.0.113.7', 'x-platform-edge': 'topsecret' })), true);
      assert.equal(platformPerimeterAllows(new Headers({ 'x-forwarded-for': '198.51.100.2', 'x-platform-edge': 'topsecret' })), false);
      assert.equal(platformPerimeterAllows(new Headers({ 'x-forwarded-for': '203.0.113.7' })), false);
      process.env.SUPER_ADMIN_ALLOWED_IPS = 'not-an-ip';
      assert.equal(platformPerimeterAllows(new Headers({ 'x-forwarded-for': '203.0.113.7', 'x-platform-edge': 'topsecret' })), false);
    } finally {
      if (priorIps === undefined) delete process.env.SUPER_ADMIN_ALLOWED_IPS; else process.env.SUPER_ADMIN_ALLOWED_IPS = priorIps;
      if (priorHeader === undefined) delete process.env.SUPER_ADMIN_ACCESS_HEADER; else process.env.SUPER_ADMIN_ACCESS_HEADER = priorHeader;
      if (priorHops === undefined) delete process.env.TRUSTED_PROXY_HOPS; else process.env.TRUSTED_PROXY_HOPS = priorHops;
    }
  });

  it('uses a dedicated isolated two-hour platform token and cookie path', async () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const token = await createPlatformToken('admin-id', 7, now);
    assert.deepEqual(await verifyPlatformToken(token, now), { adminId: 'admin-id', sessionVersion: 7 });
    assert.equal(await verifyPlatformToken(token, new Date(now.getTime() + 2 * 60 * 60 * 1000)), null);
    const cookie = platformCookieOptions(new Date(now.getTime() + 1000));
    assert.equal(cookie.path, '/super-admin');
    assert.equal(cookie.httpOnly, true);
    assert.equal(cookie.sameSite, 'strict');
  });

  it('requires a dedicated production secret', () => {
    const env = process.env as Record<string, string | undefined>;
    const priorNodeEnv = env.NODE_ENV;
    const prior = process.env.PLATFORM_ADMIN_SECRET;
    try {
      env.NODE_ENV = 'production';
      process.env.PLATFORM_ADMIN_SECRET = 'short';
      assert.throws(() => platformAdminSecret(), EnvError);
      process.env.PLATFORM_ADMIN_SECRET = 'x'.repeat(32);
      assert.equal(platformAdminSecret().length, 32);
    } finally {
      if (priorNodeEnv === undefined) delete env.NODE_ENV; else env.NODE_ENV = priorNodeEnv;
      if (prior === undefined) delete process.env.PLATFORM_ADMIN_SECRET; else process.env.PLATFORM_ADMIN_SECRET = prior;
    }
  });
});

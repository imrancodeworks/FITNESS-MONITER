import bcrypt from "bcryptjs";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { decryptSecret } from "@/backend/crypto";
import { clientIp } from "@/backend/client-ip";
import { controlDb as prisma } from "@/backend/prisma";
import { verifyTotp } from "@/backend/totp";
import { ensurePlanRules } from "@/backend/plan-rules";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { claimPasskeyChallenge, totpFallbackAllowed, verifyAdminAssertion } from "@/backend/platform-passkey";
import { PLATFORM_ADMIN_COOKIE, createPlatformToken, platformCookieOptions, verifyPlatformToken } from "@/backend/platform-session";

export { PLATFORM_ADMIN_COOKIE, createPlatformToken, platformCookieOptions, verifyPlatformToken };
const LOGIN_WINDOW_MS = 30 * 60 * 1000;
const LOGIN_MAX_FAILURES = 3;
const DUMMY_TOTP_SECRET = "JBSWY3DPEHPK3PXP";
const dummyPasswordHash = bcrypt.hash("platform-login-timing-equalizer", 12);
type Db = PrismaClient | Prisma.TransactionClient;

export interface PlatformPrincipal {
  id: string;
  email: string;
  name: string;
  sessionVersion: number;
}

export async function resolvePlatformAdminToken(token: string | null | undefined, db: Db = prisma): Promise<PlatformPrincipal | null> {
  if (!token) return null;
  const claims = await verifyPlatformToken(token);
  if (!claims) return null;
  const admin = await db.platformAdmin.findUnique({ where: { id: claims.adminId }, select: { id: true, email: true, name: true, sessionVersion: true, isActive: true } });
  if (!admin?.isActive || admin.sessionVersion !== claims.sessionVersion) return null;
  return { id: admin.id, email: admin.email, name: admin.name, sessionVersion: admin.sessionVersion };
}

export const getCurrentPlatformAdmin = cache(async (): Promise<PlatformPrincipal | null> => {
  const token = (await cookies()).get(PLATFORM_ADMIN_COOKIE)?.value;
  return resolvePlatformAdminToken(token);
});

export async function requirePlatformAdmin(): Promise<PlatformPrincipal | null> { return getCurrentPlatformAdmin(); }
export async function requirePlatformAdminPage(): Promise<PlatformPrincipal> {
  const admin = await requirePlatformAdmin();
  if (!admin) redirect("/super-admin/login");
  await ensurePlanRules();
  return admin;
}

function digest(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function accountRateKey(email: string): string { return `platform:login:account:${digest(email)}`; }
function ipRateKey(ip: string): string { return `platform:login:ip:${digest(ip)}`; }
function replayRateKey(adminId: string, counter: number): string { return `platform:totp:used:${adminId}:${counter}`; }

async function hasReachedFailureLimit(db: Db, keys: string[], now: Date): Promise<boolean> {
  const rows = await db.rateLimit.findMany({ where: { key: { in: keys } }, select: { key: true, count: true, windowStart: true } });
  return rows.some((row) => row.count >= LOGIN_MAX_FAILURES && row.windowStart.getTime() >= now.getTime() - LOGIN_WINDOW_MS);
}

async function incrementWindowCounter(db: Db, key: string, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - LOGIN_WINDOW_MS);
  await db.$executeRaw`
    INSERT INTO "RateLimit" ("key", "count", "windowStart") VALUES (${key}, 1, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < ${cutoff} THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < ${cutoff} THEN ${now} ELSE "RateLimit"."windowStart" END`;
}

export async function claimTotpStepOnce(db: Db, adminId: string, counter: number, now = new Date()): Promise<boolean> {
  const rows = await db.$queryRaw<{ key: string }[]>`
    INSERT INTO "RateLimit" ("key", "count", "windowStart")
    VALUES (${replayRateKey(adminId, counter)}, 1, ${now})
    ON CONFLICT ("key") DO NOTHING RETURNING "key"`;
  return rows.length === 1;
}

async function recordFailedLogin(email: string, ip: string, adminId: string | null, locked: boolean, now: Date): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (!locked) {
      await incrementWindowCounter(tx, accountRateKey(email), now);
      await incrementWindowCounter(tx, ipRateKey(ip), now);
    }
    await tx.platformAuditLog.create({ data: { adminId, actorEmail: email || "unknown", action: "PLATFORM_ADMIN_LOGIN_FAILED", ipAddress: ip === "unknown" ? null : ip } });
  });
}

/** Generic response for every invalid, unknown, inactive, locked, or replayed login. */
export async function platformAdminLogin(input: { email: string; password: string; code: string; headers: Headers; assertion?: AuthenticationResponseJSON | null; expectedChallenge?: string | null }, now = new Date()): Promise<{ ok: true; token: string; admin: PlatformPrincipal; method: "passkey" | "totp" } | { ok: false }> {
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 254);
  const password = String(input.password ?? "").slice(0, 512);
  const code = String(input.code ?? "");
  const usePasskey = Boolean(input.assertion && input.expectedChallenge);
  const ip = clientIp(input.headers) ?? "unknown";
  const safeEmail = email || "unknown";
  const keys = [accountRateKey(safeEmail), ipRateKey(ip)];
  const principal = await prisma.$transaction(async (tx) => {
    // Serialize attempts sharing an account or IP so concurrent requests cannot exceed the limit.
    for (const key of [...keys].sort()) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS locked`;
    const [admin, fallbackHash] = await Promise.all([
      email ? tx.platformAdmin.findUnique({ where: { email }, select: { id: true, email: true, name: true, passwordHash: true, totpSecretEncrypted: true, totpEnabled: true, sessionVersion: true, isActive: true } }) : Promise.resolve(null),
      dummyPasswordHash,
    ]);
    const passwordValid = await bcrypt.compare(password, admin?.passwordHash ?? fallbackHash);
    const totpCounter = usePasskey ? null : verifyTotp(admin?.totpSecretEncrypted && admin.totpEnabled ? decryptSecret(admin.totpSecretEncrypted) ?? DUMMY_TOTP_SECRET : DUMMY_TOTP_SECRET, code, now);
    const locked = await hasReachedFailureLimit(tx, keys, now);
    const passkeyCount = admin ? await tx.platformAdminPasskey.count({ where: { adminId: admin.id } }) : 0;
    // Second factor: a verified passkey (Face ID / fingerprint), or a TOTP code only while no passkey is enrolled (or break-glass fallback is on).
    let secondFactorOk = false;
    if (admin && passwordValid && !locked) {
      if (usePasskey) secondFactorOk = (await claimPasskeyChallenge(tx, input.expectedChallenge!, now)) && (await verifyAdminAssertion(tx, admin.id, input.expectedChallenge!, input.assertion!, now));
      else secondFactorOk = totpCounter !== null && (passkeyCount === 0 || totpFallbackAllowed());
    }
    if (!admin || !admin.isActive || !admin.totpEnabled || !admin.totpSecretEncrypted || !passwordValid || !secondFactorOk || locked) {
      if (!locked) { await incrementWindowCounter(tx, keys[0]!, now); await incrementWindowCounter(tx, keys[1]!, now); }
      await tx.platformAuditLog.create({ data: { adminId: admin?.id ?? null, actorEmail: safeEmail, action: "PLATFORM_ADMIN_LOGIN_FAILED", ipAddress: ip === "unknown" ? null : ip } });
      return null;
    }
    const claimed = usePasskey ? true : await claimTotpStepOnce(tx, admin.id, totpCounter!, now);
    const update = claimed ? await tx.platformAdmin.updateMany({ where: { id: admin.id, sessionVersion: admin.sessionVersion, isActive: true, totpEnabled: true }, data: { lastLoginAt: now } }) : { count: 0 };
    if (!update.count) {
      await incrementWindowCounter(tx, keys[0]!, now); await incrementWindowCounter(tx, keys[1]!, now);
      await tx.platformAuditLog.create({ data: { adminId: admin.id, actorEmail: admin.email, action: "PLATFORM_ADMIN_LOGIN_FAILED", ipAddress: ip === "unknown" ? null : ip } });
      return null;
    }
    await tx.rateLimit.deleteMany({ where: { key: { in: keys } } });
    await tx.platformAuditLog.create({ data: { adminId: admin.id, actorEmail: admin.email, action: "PLATFORM_ADMIN_LOGIN_SUCCESS", ipAddress: ip === "unknown" ? null : ip, afterJson: { method: usePasskey ? "passkey" : "totp" } } });
    return { id: admin.id, email: admin.email, name: admin.name, sessionVersion: admin.sessionVersion };
  });
  if (!principal) return { ok: false };
  const token = await createPlatformToken(principal.id, principal.sessionVersion, now);
  return { ok: true, token, admin: principal, method: usePasskey ? "passkey" : "totp" };
}

export async function recordPlatformLogout(admin: PlatformPrincipal, ip: string | null): Promise<void> {
  await prisma.platformAuditLog.create({ data: { adminId: admin.id, actorEmail: admin.email, action: "PLATFORM_ADMIN_LOGOUT", ipAddress: ip } });
}

export const platformLoginInternals = { accountRateKey, ipRateKey, hasReachedFailureLimit, incrementWindowCounter };

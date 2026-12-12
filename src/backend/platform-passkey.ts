import { createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { platformAdminSecret, webauthnOrigin, webauthnRpId } from "@/backend/env";
import { controlDb as prisma } from "@/backend/prisma";

/**
 * Super-Admin passkeys (WebAuthn). A passkey is a phishing-resistant second factor:
 * Face ID on iPhone / iPad / Mac, fingerprint on Android, Windows Hello on PCs.
 *
 * Challenges are carried in a short-lived signed, httpOnly cookie scoped to
 * /super-admin (no table needed) and are claimed exactly once in RateLimit, so a
 * captured assertion or cookie can never be replayed.
 */

type Db = PrismaClient | Prisma.TransactionClient;
export const PASSKEY_CHALLENGE_COOKIE = "platform_passkey_challenge";
export const PASSKEY_CHALLENGE_TTL_SECONDS = 5 * 60;
const RP_NAME = "Aimrix Platform";

type ChallengePurpose = "login" | "register";

function key(): Uint8Array {
  return new TextEncoder().encode(`${platformAdminSecret()}:passkey-challenge`);
}

export function passkeyChallengeCookieOptions(maxAgeSeconds = PASSKEY_CHALLENGE_TTL_SECONDS) {
  return { httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production", path: "/super-admin", maxAge: maxAgeSeconds };
}

export async function signPasskeyChallenge(challenge: string, purpose: ChallengePurpose, adminId: string | null): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ ch: challenge, p: purpose, a: adminId ?? "" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(now)
    .setExpirationTime(now + PASSKEY_CHALLENGE_TTL_SECONDS)
    .sign(key());
}

export async function readPasskeyChallenge(token: string | undefined | null, purpose: ChallengePurpose): Promise<{ challenge: string; adminId: string | null } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (payload.p !== purpose || typeof payload.ch !== "string" || !payload.ch) return null;
    return { challenge: payload.ch, adminId: typeof payload.a === "string" && payload.a ? payload.a : null };
  } catch {
    return null;
  }
}

/** Atomically marks a challenge as used. False when it was already consumed (replay). */
export async function claimPasskeyChallenge(db: Db, challenge: string, now = new Date()): Promise<boolean> {
  const claimKey = `platform:passkey:challenge:${createHash("sha256").update(challenge).digest("hex")}`;
  const rows = await db.$queryRaw<{ key: string }[]>`
    INSERT INTO "RateLimit" ("key", "count", "windowStart") VALUES (${claimKey}, 1, ${now})
    ON CONFLICT ("key") DO NOTHING RETURNING "key"`;
  return rows.length === 1;
}

function parseTransports(value: string | null): AuthenticatorTransport[] | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is AuthenticatorTransport => typeof item === "string") : undefined;
  } catch {
    return undefined;
  }
}

/** Discoverable-credential sign-in: the browser offers every passkey saved for this site. */
export async function createLoginOptions() {
  return generateAuthenticationOptions({ rpID: webauthnRpId(), userVerification: "required", allowCredentials: [], timeout: 120_000 });
}

export async function createRegistrationOptions(admin: { id: string; email: string; name: string }) {
  const existing = await prisma.platformAdminPasskey.findMany({ where: { adminId: admin.id }, select: { credentialId: true, transports: true } });
  return generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: webauthnRpId(),
    userID: new TextEncoder().encode(admin.id),
    userName: admin.email,
    userDisplayName: `${admin.name} (Platform admin)`,
    attestationType: "none",
    timeout: 120_000,
    // Resident key + user verification = a real passkey unlocked by Face ID / fingerprint / device PIN.
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: existing.map((item) => ({ id: item.credentialId, transports: parseTransports(item.transports) })),
  });
}

export async function verifyAndStoreRegistration(adminId: string, expectedChallenge: string, response: RegistrationResponseJSON, deviceLabel: string, db: Db = prisma) {
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: webauthnOrigin(),
    expectedRPID: webauthnRpId(),
    requireUserVerification: true,
  });
  if (!verification.verified || !verification.registrationInfo) throw new Error("Passkey could not be verified.");
  const { credential } = verification.registrationInfo;
  const duplicate = await db.platformAdminPasskey.findUnique({ where: { credentialId: credential.id }, select: { id: true } });
  if (duplicate) throw new Error("This passkey is already registered.");
  return db.platformAdminPasskey.create({
    data: {
      adminId,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: BigInt(credential.counter),
      transports: response.response.transports ? JSON.stringify(response.response.transports.slice(0, 8)) : null,
      deviceLabel: deviceLabel.trim().slice(0, 60) || "Passkey",
    },
    select: { id: true, deviceLabel: true, createdAt: true },
  });
}

/**
 * Verifies a sign-in assertion for `adminId`. Returns false (never throws) for an
 * unknown credential, a credential of another admin, or a failed signature.
 */
export async function verifyAdminAssertion(db: Db, adminId: string, expectedChallenge: string, response: AuthenticationResponseJSON, now = new Date()): Promise<boolean> {
  if (typeof response?.id !== "string" || response.id.length > 1024) return false;
  const passkey = await db.platformAdminPasskey.findUnique({ where: { credentialId: response.id } });
  if (!passkey || passkey.adminId !== adminId) return false;
  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: webauthnOrigin(),
      expectedRPID: webauthnRpId(),
      credential: { id: passkey.credentialId, publicKey: new Uint8Array(passkey.publicKey), counter: Number(passkey.counter), transports: parseTransports(passkey.transports) },
      requireUserVerification: true,
    });
    if (!verification.verified) return false;
    await db.platformAdminPasskey.update({ where: { id: passkey.id }, data: { counter: BigInt(verification.authenticationInfo.newCounter), lastUsedAt: now } });
    return true;
  } catch {
    return false;
  }
}

/**
 * Once an operator has a passkey, authenticator-app codes stop working for them
 * unless SUPER_ADMIN_TOTP_FALLBACK=true (break-glass, e.g. while replacing a phone).
 */
export function totpFallbackAllowed(): boolean {
  return process.env.SUPER_ADMIN_TOTP_FALLBACK?.trim().toLowerCase() === "true";
}

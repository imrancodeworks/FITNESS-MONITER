import { z } from "zod";

/**
 * Server secrets. There is deliberately NO fallback value anywhere: a missing
 * secret is a fatal error, never a silently-forgeable default.
 * Validated once at boot by src/instrumentation.ts and lazily on first use
 * (so `next build` does not need production secrets).
 */

const MIN_SECRET_LENGTH = 32;

const isProduction = () => process.env.NODE_ENV === "production";

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

const secretSchema = (name: string) =>
  z
    .string({ message: `${name} is not set.` })
    .trim()
    .min(1, `${name} is not set.`)
    .refine((v) => !isProduction() || v.length >= MIN_SECRET_LENGTH, {
      message: `${name} must be at least ${MIN_SECRET_LENGTH} characters in production.`,
    });

function readSecret(name: string): string {
  const parsed = secretSchema(name).safeParse(process.env[name]);
  if (!parsed.success) {
    throw new EnvError(
      `${parsed.error.issues[0]?.message ?? `${name} is invalid.`} Generate one with: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
    );
  }
  return parsed.data;
}

/** Key material for staff session JWTs. Throws when SESSION_SECRET is missing / too short. */
export function sessionSecret(): string {
  return readSecret("SESSION_SECRET");
}

/** Separate signing key for platform-admin JWTs; never derived from gym sessions. */
export function platformAdminSecret(): string {
  return readSecret("PLATFORM_ADMIN_SECRET");
}

/** Key material for signed public links / derived keys (RECEIPT_LINK_SECRET, else SESSION_SECRET). */
export function signingSecret(): string {
  return process.env.RECEIPT_LINK_SECRET?.trim() ? readSecret("RECEIPT_LINK_SECRET") : sessionSecret();
}

export function webauthnRpId(): string {
  return process.env.WEBAUTHN_RP_ID?.trim() || "localhost";
}

export function webauthnOrigin(): string {
  return process.env.WEBAUTHN_ORIGIN?.trim() || process.env.APP_BASE_URL?.trim() || "http://localhost:3060";
}

/** Fails fast at server start-up. Called from instrumentation.ts. */
export function validateServerEnv(): void {
  sessionSecret();
  signingSecret();
  if (isProduction()) platformAdminSecret();
  if (!process.env.DATABASE_URL?.trim()) throw new EnvError("DATABASE_URL is not set.");
}

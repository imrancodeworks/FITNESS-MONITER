import { createHmac, timingSafeEqual } from "node:crypto";
import { signingSecret } from "@/backend/env";

/**
 * Server-side HMAC signing for public, tamper-proof links and tokens
 * (receipts, tap-to-pay pages, kiosk QR codes). Each purpose is
 * domain-separated so a token for one can never be replayed as another.
 */

export type SigningPurpose =
  | "receipt"
  | "pay"
  | "kiosk-qr"
  | "kiosk-session"
  | "member-link"
  | "member-pass"
  | "member-otp"
  | "member-pick"
  | "device-push";

/** RECEIPT_LINK_SECRET, else SESSION_SECRET. No fallback: throws when unset. */
function secret(): string {
  return signingSecret();
}

export function hmac(purpose: SigningPurpose, data: string): string {
  return createHmac("sha256", secret()).update(`${purpose}:${data}`).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** "<id>.<signature>" */
export function signId(purpose: SigningPurpose, id: string): string {
  return `${id}.${hmac(purpose, id)}`;
}

/** Returns the id when authentic, else null. */
export function verifySignedId(purpose: SigningPurpose, token: string): string | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const id = token.slice(0, dot);
  return safeEqual(token.slice(dot + 1), hmac(purpose, id)) ? id : null;
}

/** "<id>.<expiresAtMs>.<signature>" — like signId, but expires. */
export function signExpiring(purpose: SigningPurpose, id: string, ttlMs: number, now = Date.now()): string {
  const exp = now + ttlMs;
  return `${id}.${exp}.${hmac(purpose, `${id}:${exp}`)}`;
}

/** Returns the id when authentic and unexpired, else null. */
export function verifyExpiring(purpose: SigningPurpose, token: string, now = Date.now()): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [id, expStr, sig] = parts as [string, string, string];
  const exp = Number(expStr);
  if (!id || !Number.isFinite(exp) || exp < now) return null;
  return safeEqual(sig, hmac(purpose, `${id}:${exp}`)) ? id : null;
}

/** Purpose-bound key material (e.g. member-app JWTs), never equal to the staff session key. */
export function derivedKey(label: string): Uint8Array {
  return new Uint8Array(createHmac("sha256", secret()).update(`derive:${label}`).digest());
}

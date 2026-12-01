import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD_SECONDS = 30;
const DIGITS = 6;

export function encodeBase32(input: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of input) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

export function decodeBase32(secret: string): Buffer {
  const normalized = secret.toUpperCase().replace(/[\s=-]/g, "");
  if (!normalized || /[^A-Z2-7]/.test(normalized)) throw new Error("Invalid Base32 TOTP secret.");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of normalized) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function generateTotpCode(secret: string, counter: number): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error("Invalid TOTP counter.");
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(secret)).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24) | ((digest[offset + 1]! & 0xff) << 16) | ((digest[offset + 2]! & 0xff) << 8) | (digest[offset + 3]! & 0xff);
  return String(binary % (10 ** DIGITS)).padStart(DIGITS, "0");
}

/** RFC 6238 / SHA-1 with a 30-second step and one-step clock tolerance. */
export function verifyTotp(secret: string, code: string, now = new Date()): number | null {
  let key: Buffer;
  try { key = decodeBase32(secret); } catch { key = Buffer.alloc(20); }
  const wellFormed = /^\d{6}$/.test(code);
  const candidate = Buffer.from((wellFormed ? code : "").padEnd(DIGITS, "0").slice(0, DIGITS), "ascii");
  const current = Math.floor(now.getTime() / 1000 / PERIOD_SECONDS);
  let match: number | null = null;
  // Check the full skew window, comparing fixed-length buffers in constant time.
  for (const counter of [current, current - 1, current + 1]) {
    if (counter < 0) continue;
    const expected = Buffer.from(generateTotpCode(encodeBase32(key), counter), "ascii");
    const equal = timingSafeEqual(candidate, expected);
    if (wellFormed && equal && (match === null || Math.abs(counter - current) < Math.abs(match - current))) match = counter;
  }
  return match;
}

export function totpAuthUri(secret: string, email: string, issuer = "Aimrix Platform"): string {
  const label = `${issuer}:${email}`;
  const query = new URLSearchParams({ secret, issuer, algorithm: "SHA1", digits: "6", period: String(PERIOD_SECONDS) });
  return `otpauth://totp/${encodeURIComponent(label)}?${query.toString()}`;
}

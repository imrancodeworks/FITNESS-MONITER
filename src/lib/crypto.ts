import { createCipheriv, createDecipheriv, randomBytes, createHash, hkdfSync } from "node:crypto";

function getKey(): Buffer {
  if (process.env.TOKEN_ENCRYPTION_KEY) {
    return createHash("sha256").update(process.env.TOKEN_ENCRYPTION_KEY).digest();
  }
  const secret = process.env.SESSION_SECRET || "fitness-moniter-session-secret-default-key-32bytes!";
  const derived = hkdfSync("sha256", secret, "gym-crm-token-encryption-salt", "gym-crm-aes-256-gcm-key-v1", 32);
  return Buffer.from(derived);
}

function getLegacySessionKey(): Buffer | null {
  if (process.env.TOKEN_ENCRYPTION_KEY) return null;
  const secret = process.env.SESSION_SECRET || "fitness-moniter-session-secret-default-key-32bytes!";
  return createHash("sha256").update(secret).digest();
}

/**
 * Encrypts a sensitive string using AES-256-GCM.
 * Output format: base64url(iv).base64url(authTag).base64url(ciphertext)
 */
export function encryptSecret(plainText: string): string {
  if (!plainText) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

/**
 * Decrypts a string encrypted with encryptSecret.
 * Returns null if tampering is detected or invalid format.
 */
export function decryptSecret(cipherText: string): string | null {
  if (!cipherText) return null;
  const parts = cipherText.split(".");
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const encrypted = Buffer.from(parts[2], "base64url");
    for (const key of [getKey(), getLegacySessionKey()].filter((k): k is Buffer => k !== null)) {
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
      } catch {
        // Existing tokens encrypted before HKDF support remain readable.
      }
    }
    return null;
  } catch {
    return null;
  }
}

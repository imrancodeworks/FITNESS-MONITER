// Client-safe helpers for per-form idempotency keys.

export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * Random 128-bit key. Uses crypto.getRandomValues, which (unlike
 * crypto.randomUUID) also works on plain-HTTP LAN origins such as a
 * front-desk PC opening http://192.168.x.x.
 */
export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

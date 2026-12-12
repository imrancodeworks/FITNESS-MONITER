import { hmac, safeEqual } from "@/backend/signing";

/**
 * Kiosk QR anti-fraud tokens.
 *
 * The reception screen shows a QR that rotates every 15 s. It encodes
 *   /checkin/<gymId>?t=<window>.<hmac(gymId:window)>
 * A scanned QR is accepted for a short grace period only, so a photo shared
 * on WhatsApp is useless within a minute. Opening a fresh QR issues a
 * 3-minute "scan session" that authorises one check-in form submission.
 */

export const KIOSK_ROTATE_MS = 15_000;
/** How many previous windows are still accepted (scan + page-load latency). */
const QR_GRACE_WINDOWS = 3;
const SESSION_TTL_MS = 3 * 60_000;

function windowOf(at: number): number {
  return Math.floor(at / KIOSK_ROTATE_MS);
}

export function kioskQrToken(gymId: string, now = Date.now()): { token: string; expiresAt: number } {
  const w = windowOf(now);
  return { token: `${w}.${hmac("kiosk-qr", `${gymId}:${w}`)}`, expiresAt: (w + 1) * KIOSK_ROTATE_MS };
}

export function verifyKioskQrToken(gymId: string, token: string, now = Date.now()): boolean {
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const w = Number(token.slice(0, dot));
  const current = windowOf(now);
  if (!Number.isInteger(w) || w > current || w < current - QR_GRACE_WINDOWS) return false;
  return safeEqual(token.slice(dot + 1), hmac("kiosk-qr", `${gymId}:${w}`));
}

export function kioskCheckinUrl(baseUrl: string, gymId: string, token: string): string {
  return `${baseUrl}/checkin/${encodeURIComponent(gymId)}?t=${encodeURIComponent(token)}`;
}

/** "<gymId>.<expiresAtMs>.<sig>" — authorises a check-in submission briefly. */
export function issueScanSession(gymId: string, now = Date.now()): string {
  const exp = now + SESSION_TTL_MS;
  return `${gymId}.${exp}.${hmac("kiosk-session", `${gymId}:${exp}`)}`;
}

/** Returns the gymId when the session is authentic and unexpired. */
export function verifyScanSession(session: string, now = Date.now()): string | null {
  const parts = session.split(".");
  if (parts.length !== 3) return null;
  const [gymId, expStr, sig] = parts as [string, string, string];
  const exp = Number(expStr);
  if (!gymId || !Number.isFinite(exp) || exp < now || exp > now + SESSION_TTL_MS + 5_000) return null;
  return safeEqual(sig, hmac("kiosk-session", `${gymId}:${exp}`)) ? gymId : null;
}

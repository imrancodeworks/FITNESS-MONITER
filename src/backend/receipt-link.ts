import { headers } from "next/headers";
import { signId, verifySignedId } from "@/backend/signing";

/**
 * Members don't have logins, so links sent over WhatsApp are HMAC-signed:
 *   receipts  /r/<paymentId>.<sig>
 *   payments  /p/<membershipId>.<sig>
 */

export function signReceiptToken(paymentId: string): string {
  return signId("receipt", paymentId);
}

/** Returns the payment id when the token is authentic, else null. */
export function verifyReceiptToken(token: string): string | null {
  return verifySignedId("receipt", token);
}

export function signPayToken(membershipId: string): string {
  return signId("pay", membershipId);
}

export function verifyPayToken(token: string): string | null {
  return verifySignedId("pay", token);
}

/**
 * Absolute origin for links sent outside the app. Prefers APP_BASE_URL
 * (set this in production), else derives it from the current request.
 */
export async function getAppBaseUrl(): Promise<string> {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

export function publicReceiptUrl(baseUrl: string, paymentId: string): string {
  return `${baseUrl}/r/${signReceiptToken(paymentId)}`;
}

/** Mobile tap-to-pay page (UPI app buttons + QR) — clickable inside WhatsApp, unlike upi:// links. */
export function publicPayUrl(baseUrl: string, membershipId: string): string {
  return `${baseUrl}/p/${signPayToken(membershipId)}`;
}

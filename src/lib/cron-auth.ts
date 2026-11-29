import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

function sha256(v: string): Buffer {
  return createHash("sha256").update(v).digest();
}

/**
 * Verifies "Authorization: Bearer <CRON_SECRET>" (Vercel Cron's convention).
 * Returns an error response to send, or null when authorised.
 */
export function cronAuthError(req: NextRequest): NextResponse | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 503 });
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  // Hash both sides so the comparison is constant-time regardless of length.
  if (!given || !timingSafeEqual(sha256(given), sha256(secret))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

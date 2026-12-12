import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { clientIp } from "@/backend/client-ip";
import { hitRateLimit } from "@/backend/rate-limit";
import { platformNotFound, platformSameOrigin } from "@/backend/platform-http";
import { PASSKEY_CHALLENGE_COOKIE, createLoginOptions, passkeyChallengeCookieOptions, signPasskeyChallenge } from "@/backend/platform-passkey";

const NO_STORE = { "Cache-Control": "no-store" };

/** Issues a one-time WebAuthn challenge for passkey sign-in (no account is revealed). */
export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: NO_STORE });
  const ip = clientIp(request.headers) ?? "unknown";
  const rl = await hitRateLimit(`platform:passkey:options:${createHash("sha256").update(ip).digest("hex")}`, 20, 15 * 60 * 1000);
  if (rl.limited) return NextResponse.json({ ok: false, error: "Too many attempts. Try again later." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "900" } });
  const options = await createLoginOptions();
  const response = NextResponse.json({ ok: true, options }, { headers: NO_STORE });
  response.cookies.set(PASSKEY_CHALLENGE_COOKIE, await signPasskeyChallenge(options.challenge, "login", null), passkeyChallengeCookieOptions());
  return response;
}

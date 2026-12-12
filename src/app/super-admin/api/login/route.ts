import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { platformAdminLogin, platformCookieOptions } from "@/backend/platform-auth";
import { PLATFORM_ADMIN_COOKIE } from "@/backend/platform-session";
import { platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { PASSKEY_CHALLENGE_COOKIE, passkeyChallengeCookieOptions, readPasskeyChallenge } from "@/backend/platform-passkey";

const b64url = z.string().max(4096).regex(/^[A-Za-z0-9_-]*={0,2}$/);
const Assertion = z.object({
  id: b64url,
  rawId: b64url,
  type: z.literal("public-key"),
  response: z.object({ clientDataJSON: b64url, authenticatorData: b64url, signature: b64url, userHandle: b64url.optional() }).passthrough(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().max(32).optional().nullable(),
}).passthrough();
const LoginInput = z.object({ email: z.string().max(254).default(""), password: z.string().max(512).default(""), code: z.string().max(32).default(""), assertion: Assertion.optional() }).strict();
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Sign-in request rejected." }, { status: 403, headers: NO_STORE });
  const raw = await readPlatformJson(request, 16_384);
  const parsed = LoginInput.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid sign-in request." }, { status: 400, headers: NO_STORE });
  const challenge = parsed.data.assertion ? await readPasskeyChallenge((await cookies()).get(PASSKEY_CHALLENGE_COOKIE)?.value, "login") : null;
  if (parsed.data.assertion && !challenge) return NextResponse.json({ ok: false, error: "Passkey request expired. Try again." }, { status: 401, headers: NO_STORE });
  const result = await platformAdminLogin({
    email: parsed.data.email,
    password: parsed.data.password,
    code: parsed.data.code,
    headers: request.headers,
    assertion: (parsed.data.assertion as AuthenticationResponseJSON | undefined) ?? null,
    expectedChallenge: challenge?.challenge ?? null,
  });
  const response = result.ok
    ? NextResponse.json({ ok: true }, { headers: NO_STORE })
    : NextResponse.json({ ok: false, error: parsed.data.assertion ? "Email, password, or passkey is incorrect." : "Email, password, or authenticator code is incorrect." }, { status: 401, headers: NO_STORE });
  response.cookies.set(PASSKEY_CHALLENGE_COOKIE, "", passkeyChallengeCookieOptions(0));
  if (result.ok) response.cookies.set(PLATFORM_ADMIN_COOKIE, result.token, platformCookieOptions(new Date(Date.now() + 2 * 60 * 60 * 1000)));
  return response;
}

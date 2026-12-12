import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { PASSKEY_CHALLENGE_COOKIE, createRegistrationOptions, passkeyChallengeCookieOptions, signPasskeyChallenge } from "@/backend/platform-passkey";
import { verifyPlatformStepUp } from "@/backend/platform-stepup";
import { prisma } from "@/backend/prisma";

const NO_STORE = { "Cache-Control": "no-store" };
const Input = z.object({ password: z.string().min(1).max(512) }).strict();

export async function GET(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const passkeys = await prisma.platformAdminPasskey.findMany({ where: { adminId: admin.id }, orderBy: { createdAt: "asc" }, select: { id: true, deviceLabel: true, createdAt: true, lastUsedAt: true } });
  return NextResponse.json({ ok: true, passkeys }, { headers: NO_STORE });
}

/** Step 1 of enrolment: confirm the password, then receive WebAuthn creation options. */
export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: NO_STORE });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const parsed = Input.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Enter your password to continue." }, { status: 400, headers: NO_STORE });
  const stepUp = await verifyPlatformStepUp(admin.id, parsed.data.password);
  if (stepUp === "locked") return NextResponse.json({ ok: false, error: "Too many attempts. Try again in 15 minutes." }, { status: 429, headers: NO_STORE });
  if (stepUp !== "ok") return NextResponse.json({ ok: false, error: "Password is incorrect." }, { status: 401, headers: NO_STORE });
  if ((await prisma.platformAdminPasskey.count({ where: { adminId: admin.id } })) >= 10) return NextResponse.json({ ok: false, error: "Remove an old passkey before adding another (limit 10)." }, { status: 400, headers: NO_STORE });
  const options = await createRegistrationOptions(admin);
  const response = NextResponse.json({ ok: true, options }, { headers: NO_STORE });
  response.cookies.set(PASSKEY_CHALLENGE_COOKIE, await signPasskeyChallenge(options.challenge, "register", admin.id), passkeyChallengeCookieOptions());
  return response;
}

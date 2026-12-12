import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { writePlatformAudit } from "@/backend/platform-audit";
import { platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { PASSKEY_CHALLENGE_COOKIE, claimPasskeyChallenge, passkeyChallengeCookieOptions, readPasskeyChallenge, verifyAndStoreRegistration } from "@/backend/platform-passkey";
import { prisma } from "@/backend/prisma";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_PASSKEYS = 10;
const b64url = z.string().max(8192).regex(/^[A-Za-z0-9_-]*={0,2}$/);
const Input = z.object({
  label: z.string().trim().min(1).max(60),
  response: z.object({
    id: b64url, rawId: b64url, type: z.literal("public-key"),
    response: z.object({ clientDataJSON: b64url, attestationObject: b64url, transports: z.array(z.string().max(32)).max(8).optional() }).passthrough(),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  }).passthrough(),
}).strict();

/** Step 2 of enrolment: verify the authenticator's attestation and store the public key. */
export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: NO_STORE });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const parsed = Input.safeParse(await readPlatformJson(request, 32_768));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid passkey response." }, { status: 400, headers: NO_STORE });
  const challenge = await readPasskeyChallenge((await cookies()).get(PASSKEY_CHALLENGE_COOKIE)?.value, "register");
  if (!challenge || challenge.adminId !== admin.id) return NextResponse.json({ ok: false, error: "Passkey setup expired. Start again." }, { status: 400, headers: NO_STORE });
  try {
    const created = await prisma.$transaction(async (tx) => {
      if (!(await claimPasskeyChallenge(tx, challenge.challenge))) throw new Error("Passkey setup expired. Start again.");
      // The limit is checked again here: several setups started in parallel must not pass 10 together.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`platform:passkeys:${admin.id}`}, 0)) IS NULL AS locked`;
      if ((await tx.platformAdminPasskey.count({ where: { adminId: admin.id } })) >= MAX_PASSKEYS) throw new Error("Remove an old passkey before adding another (limit 10).");
      const passkey = await verifyAndStoreRegistration(admin.id, challenge.challenge, parsed.data.response as RegistrationResponseJSON, parsed.data.label, tx);
      await writePlatformAudit(tx, { adminId: admin.id, actorEmail: admin.email, action: "PLATFORM_ADMIN_PASSKEY_ADDED", ipAddress: clientIp(request.headers), afterJson: { passkeyId: passkey.id, label: passkey.deviceLabel } });
      return passkey;
    });
    const response = NextResponse.json({ ok: true, passkey: created }, { headers: NO_STORE });
    response.cookies.set(PASSKEY_CHALLENGE_COOKIE, "", passkeyChallengeCookieOptions(0));
    return response;
  } catch (error) {
    const message = error instanceof Error && /expired|already registered|could not be verified|limit 10/i.test(error.message) ? error.message : "Passkey could not be verified. Try again.";
    return NextResponse.json({ ok: false, error: message }, { status: 400, headers: NO_STORE });
  }
}

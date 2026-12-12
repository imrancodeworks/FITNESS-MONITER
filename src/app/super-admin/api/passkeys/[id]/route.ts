import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { writePlatformAudit } from "@/backend/platform-audit";
import { platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { verifyPlatformStepUp } from "@/backend/platform-stepup";
import { prisma } from "@/backend/prisma";

const NO_STORE = { "Cache-Control": "no-store" };
const Input = z.object({ password: z.string().min(1).max(512) }).strict();

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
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
  const { id } = await context.params;
  const removed = await prisma.$transaction(async (tx) => {
    // Scoped to the signed-in admin: one operator can never remove another's passkey.
    const passkey = await tx.platformAdminPasskey.findFirst({ where: { id: String(id).slice(0, 64), adminId: admin.id }, select: { id: true, deviceLabel: true } });
    if (!passkey) return null;
    await tx.platformAdminPasskey.delete({ where: { id: passkey.id } });
    await writePlatformAudit(tx, { adminId: admin.id, actorEmail: admin.email, action: "PLATFORM_ADMIN_PASSKEY_REMOVED", ipAddress: clientIp(request.headers), beforeJson: { passkeyId: passkey.id, label: passkey.deviceLabel } });
    return passkey;
  });
  if (!removed) return NextResponse.json({ ok: false, error: "Passkey not found." }, { status: 404, headers: NO_STORE });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

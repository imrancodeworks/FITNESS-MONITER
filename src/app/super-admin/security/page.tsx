import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { totpFallbackAllowed } from "@/backend/platform-passkey";
import { prisma } from "@/backend/prisma";
import { Panel } from "../components";
import { PasskeyManager } from "./passkey-manager";

export const dynamic = "force-dynamic";

export default async function PlatformSecurityPage() {
  const admin = await requirePlatformAdminPage();
  const passkeys = await prisma.platformAdminPasskey.findMany({ where: { adminId: admin.id }, orderBy: { createdAt: "asc" }, select: { id: true, deviceLabel: true, createdAt: true, lastUsedAt: true } });
  return <Panel name={admin.name} email={admin.email}>
    <p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">ACCOUNT SECURITY</p>
    <h1 className="mt-2 text-3xl font-bold">Two-step verification</h1>
    <p className="mt-2 max-w-2xl text-white/60">Register a passkey on each device you use. Your iPhone unlocks it with Face ID, Android phones with fingerprint, laptops with Touch ID or Windows Hello. Passkeys cannot be phished or reused on fake sites.</p>
    <div className="mt-6 grid gap-4 md:grid-cols-2">
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/60">Passkeys registered</p><p className="mt-2 text-3xl font-bold text-[#DAF7A6]">{passkeys.length}</p><p className="mt-1 text-xs text-white/45">{passkeys.length === 0 ? "Add one now — until you do, sign-in uses your authenticator app code." : "Sign-in requires one of these passkeys."}</p></section>
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/60">Authenticator-code fallback</p><p className={`mt-2 text-3xl font-bold ${passkeys.length > 0 && !totpFallbackAllowed() ? "text-[#DAF7A6]" : "text-[#FFC300]"}`}>{passkeys.length === 0 ? "In use" : totpFallbackAllowed() ? "Allowed" : "Disabled"}</p><p className="mt-1 text-xs text-white/45">Break-glass only: set SUPER_ADMIN_TOTP_FALLBACK=true on the server if every passkey device is lost.</p></section>
    </div>
    <PasskeyManager initial={passkeys.map((item) => ({ id: item.id, deviceLabel: item.deviceLabel, createdAt: item.createdAt.toISOString(), lastUsedAt: item.lastUsedAt?.toISOString() ?? null }))} />
  </Panel>;
}

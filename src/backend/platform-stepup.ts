import bcrypt from "bcryptjs";
import { controlDb as prisma } from "@/backend/prisma";
import { hitRateLimit, resetRateLimit } from "@/backend/rate-limit";

/**
 * Re-authentication for security-sensitive operator changes (adding/removing a passkey).
 * A stolen session cookie alone can never enrol an attacker's passkey.
 */
export async function verifyPlatformStepUp(adminId: string, password: string): Promise<"ok" | "invalid" | "locked"> {
  const key = `platform:stepup:${adminId}`;
  const rl = await hitRateLimit(key, 5, 15 * 60 * 1000);
  if (rl.limited) return "locked";
  const admin = await prisma.platformAdmin.findUnique({ where: { id: adminId }, select: { passwordHash: true, isActive: true } });
  if (!admin?.isActive) return "invalid";
  const ok = await bcrypt.compare(String(password ?? "").slice(0, 512), admin.passwordHash);
  if (ok) await resetRateLimit(key);
  return ok ? "ok" : "invalid";
}

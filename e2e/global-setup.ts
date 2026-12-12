import { PrismaClient } from "@prisma/client";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import { encryptSecret } from "../src/backend/crypto";
import { DEMO_E2E_ADMIN_EMAIL, DEMO_E2E_ADMIN_PASSWORD, DEMO_E2E_TOTP_SECRET } from "./demo-admin";

/**
 * Login is rate-limited per account and per IP (src/app/login/page.tsx). Each
 * run starts from clean counters so earlier runs in the last 15 minutes don't
 * lock the shared demo accounts.
 */
export default async function globalSetup() {
  loadEnvConfig(process.cwd());
  const dbUrl = new URL(process.env.DATABASE_URL ?? "");
  const database = dbUrl.pathname.replace(/^\//, "");
  const isolated = process.env.PLAYWRIGHT_ISOLATED_DB === "1" && database === "fitness_e2e";
  if (!["localhost", "127.0.0.1", "::1"].includes(dbUrl.hostname) || (database !== "fitness_db" && !isolated)) {
    throw new Error("Playwright fixtures are restricted to local fitness_db, or explicitly isolated fitness_e2e.");
  }
  const prisma = new PrismaClient();
  try {
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
    const passwordHash = await bcrypt.hash(DEMO_E2E_ADMIN_PASSWORD, 10);
    const existing = await prisma.platformAdmin.findUnique({ where: { email: DEMO_E2E_ADMIN_EMAIL }, select: { id: true } });
    const admin = await prisma.platformAdmin.upsert({
      where: { email: DEMO_E2E_ADMIN_EMAIL },
      create: { email: DEMO_E2E_ADMIN_EMAIL, name: "Step 4 E2E Platform Admin", passwordHash, totpSecretEncrypted: encryptSecret(DEMO_E2E_TOTP_SECRET), totpEnabled: true, isActive: true },
      update: { name: "Step 4 E2E Platform Admin", passwordHash, totpSecretEncrypted: encryptSecret(DEMO_E2E_TOTP_SECRET), totpEnabled: true, isActive: true, sessionVersion: { increment: 1 } },
      select: { id: true, email: true },
    });
    // Isolate the demo-reset quota for this dedicated local E2E principal.
    await prisma.rateLimit.deleteMany({ where: { key: `demo:reset:${admin.id}` } });
    if (!existing) await prisma.platformAuditLog.create({ data: { adminId: admin.id, actorEmail: admin.email, action: "E2E_PLATFORM_ADMIN_PROVISIONED" } });
  } finally {
    await prisma.$disconnect();
  }
}

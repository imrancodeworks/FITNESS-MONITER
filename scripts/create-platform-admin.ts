import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import { encryptSecret } from "../src/backend/crypto";
import { generateTotpSecret, totpAuthUri } from "../src/backend/totp";

function parseArgs(args: string[]) {
  const values: Record<string, string> = {};
  let resetTotp = false;
  let resetPasskeys = false;
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--reset-totp") { resetTotp = true; continue; }
    // Break-glass: every passkey device lost. Removes the operator's passkeys so TOTP works again.
    if (args[i] === "--reset-passkeys") { resetPasskeys = true; continue; }
    if (args[i] === "--dry-run") { dryRun = true; continue; }
    const match = /^--([a-z-]+)=(.*)$/.exec(args[i]!);
    if (match) { values[match[1]!] = match[2]!; continue; }
    if (args[i]!.startsWith("--") && args[i + 1] && !args[i + 1]!.startsWith("--")) { values[args[i]!.slice(2)] = args[++i]!; continue; }
    throw new Error(`Unexpected argument: ${args[i]}`);
  }
  return { values, resetTotp, resetPasskeys, dryRun };
}

async function main(): Promise<number> {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const { values, resetTotp, resetPasskeys, dryRun } = parseArgs(process.argv.slice(2));
  const email = (values.email ?? "").trim().toLowerCase();
  const name = (values.name ?? "").trim();
  const password = values.password ?? process.env.PLATFORM_ADMIN_INIT_PASSWORD ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error("Provide a valid --email.");
  if (name.length < 2 || name.length > 100) throw new Error("Provide a --name between 2 and 100 characters.");
  if (dryRun) {
    console.log(JSON.stringify({ status: "DRY_RUN", email, name, resetTotp, resetPasskeys, passwordProvided: Boolean(password) }));
    return 0;
  }
  if (password.length < 12 || password.length > 200) throw new Error("Provide --password or PLATFORM_ADMIN_INIT_PASSWORD (12–200 characters).");

  const { prisma } = await import("../src/backend/prisma");
  try {
    const existing = await prisma.platformAdmin.findUnique({ where: { email }, select: { id: true, totpSecretEncrypted: true, totpEnabled: true } });
    const shouldCreateTotp = !existing?.totpSecretEncrypted || resetTotp;
    const secret = shouldCreateTotp ? generateTotpSecret() : null;
    const passwordHash = await bcrypt.hash(password, 12);
    const admin = await prisma.$transaction(async (tx) => {
      const result = existing
        ? await tx.platformAdmin.update({ where: { id: existing.id }, data: { name, passwordHash, ...(secret ? { totpSecretEncrypted: encryptSecret(secret) } : {}), totpEnabled: true, sessionVersion: { increment: 1 }, isActive: true } })
        : await tx.platformAdmin.create({ data: { email, name, passwordHash, totpSecretEncrypted: encryptSecret(secret!), totpEnabled: true } });
      const removed = resetPasskeys ? (await tx.platformAdminPasskey.deleteMany({ where: { adminId: result.id } })).count : 0;
      await tx.platformAuditLog.create({ data: { adminId: result.id, actorEmail: email, action: "PLATFORM_ADMIN_PROVISIONED", afterJson: { email, name, totpReset: Boolean(secret), passkeysRemoved: removed } } });
      return result;
    });
    console.log(JSON.stringify({ status: existing ? "UPDATED" : "CREATED", email: admin.email, totpConfigured: admin.totpEnabled }));
    if (secret) console.log(totpAuthUri(secret, email));
    return 0;
  } finally { await prisma.$disconnect(); }
}

main().then((code) => process.exit(code), (error) => {
  console.error(JSON.stringify({ status: "FAILED", error: error instanceof Error ? error.message : "Platform admin provisioning failed." }));
  process.exit(1);
});

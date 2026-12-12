import { loadEnvConfig } from "@next/env";

function parseArgs(args: string[]) {
  const values: Record<string, string> = {};
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dry-run") { dryRun = true; continue; }
    const match = /^--([a-z-]+)=(.*)$/.exec(args[i]);
    if (match) { values[match[1]] = match[2]; continue; }
    if (args[i].startsWith("--") && args[i + 1] && !args[i + 1].startsWith("--")) { values[args[i].slice(2)] = args[++i]; continue; }
    throw new Error(`Unexpected argument: ${args[i]}`);
  }
  return { values, dryRun };
}

async function main(): Promise<number> {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const { prisma } = await import("../src/backend/prisma");
  try {
    const { values, dryRun } = parseArgs(process.argv.slice(2));
    const required = ["name", "slug", "owner-email", "owner-name", "tier"];
    for (const key of required) if (!values[key]) throw new Error(`Missing --${key}.`);
    const password = dryRun ? (process.env.TENANT_OWNER_PASSWORD || "dry-run-password-not-used") : process.env.TENANT_OWNER_PASSWORD;
    if (!password) throw new Error("Set TENANT_OWNER_PASSWORD in the process environment; it is never printed or logged.");
    const { provisionTenant } = await import("../src/backend/tenant-provisioning");
    const result = await provisionTenant({ name: values.name, slug: values.slug, ownerEmail: values["owner-email"], ownerName: values["owner-name"], tier: values.tier as "starter" | "pro" | "enterprise", password }, { dryRun });
    console.log(JSON.stringify({ status: result.dryRun ? "DRY_RUN" : result.created ? "CREATED" : "ALREADY_PROVISIONED", ...result }));
    return 0;
  } catch (err) {
    console.error(JSON.stringify({ status: "FAILED", error: err instanceof Error ? err.message : "Provisioning failed." }));
    return 1;
  } finally { await prisma.$disconnect(); }
}

main().then((code) => process.exit(code), () => process.exit(1));

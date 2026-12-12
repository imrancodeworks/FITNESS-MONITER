/**
 * Companies with their own schema (TENANT_SCHEMAS=1).
 *   npm run company:create -- --name=… --slug=… --owner-email=… --owner-name=… --tier=starter|pro|enterprise
 *     (the owner's first password comes from TENANT_OWNER_PASSWORD)
 *   npm run db:migrate:companies   # after `prisma migrate deploy`, on every release
 */
import { loadEnvConfig } from "@next/env";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const { controlDb } = await import("../src/backend/prisma");
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === "prepare") {
      const { createCompanySchema } = await import("../src/backend/tenancy/provision");
      const wanted = Number(rest[0] ?? 10);
      let ready = await controlDb.company.count({ where: { claimedAt: null, retiredAt: null } });
      for (; ready < wanted; ready++) await createCompanySchema();
      console.log(`${ready} company space(s) ready for new customers.`);
      return;
    }
    if (command === "migrate") {
      const { companyUrl } = await import("../src/backend/tenancy/client");
      // Prepared and in-use alike: every schema must match the release.
      const companies = await controlDb.company.findMany({ select: { schema: true }, orderBy: { createdAt: "asc" } });
      for (const { schema: companySchema } of companies) {
        const url = companyUrl(companySchema);
        const result = spawnSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: "inherit" });
        if (result.status !== 0) throw new Error(`Migration failed for ${companySchema}.`);
      }
      console.log(`${companies.length} company schema(s) up to date.`);
      return;
    }
    if (command !== "create") throw new Error("Use: companies.ts create|prepare [count]|migrate");
    const args = Object.fromEntries(rest.map((arg) => /^--([a-z-]+)=(.*)$/.exec(arg)?.slice(1) ?? [arg, ""]));
    const password = process.env.TENANT_OWNER_PASSWORD;
    if (!password) throw new Error("Set TENANT_OWNER_PASSWORD; it is never printed or logged.");
    const { claimCompanySchema, releaseCompanySchema } = await import("../src/backend/tenancy/registry");
    const { runInCompany } = await import("../src/backend/tenancy/context");
    const { writePlatformAudit } = await import("../src/backend/platform-audit");
    const { locate } = await import("../src/backend/tenancy/registry");
    const { claimLoginEmail } = await import("../src/backend/tenancy/directory");
    const { provisionTenant, validateTenantInput } = await import("../src/backend/tenant-provisioning");
    const input = validateTenantInput({ name: args.name ?? "", slug: args.slug ?? "", ownerEmail: args["owner-email"] ?? "", ownerName: args["owner-name"] ?? "", tier: args.tier as "starter" | "pro" | "enterprise", password });
    const schema = await claimCompanySchema();
    try {
      await runInCompany(schema, async () => {
        const release = await claimLoginEmail(input.ownerEmail);
        try {
          if (await locate("Gym", "slug", input.slug)) throw new Error("That slug is already in use.");
          const result = await provisionTenant(input);
          await writePlatformAudit(controlDb, { adminId: null, actorEmail: "cli:company:create", action: "COMPANY_SCHEMA_CREATED", targetGymId: result.gymId, ipAddress: null, afterJson: { schema, slug: input.slug } });
          console.log(JSON.stringify({ status: "CREATED", schema, gymId: result.gymId, name: result.name }));
        } catch (err) { await release(); throw err; }
      });
    } catch (err) { await releaseCompanySchema(schema); throw err; }
  } finally { await controlDb.$disconnect(); }
}

main().then(() => process.exit(0), (err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });

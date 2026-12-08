#!/usr/bin/env node
/**
 * CI / staging gate: applies every migration with `prisma migrate deploy`, then
 * proves the database is exactly what production will run:
 *   - every folder in prisma/migrations is recorded as applied (none failed / rolled back / missing),
 *   - no applied migration is unknown to this checkout (drift),
 *   - the append-only audit triggers exist and actually refuse UPDATE and DELETE.
 * Exit 0 = pass, 1 = fail. Usage: node scripts/ci/verify-migrations.cjs [--skip-deploy]
 */
const { spawnSync } = require("node:child_process");
const { readdirSync } = require("node:fs");
const path = require("node:path");
const { loadEnvConfig } = require("@next/env");

loadEnvConfig(process.cwd());
const { PrismaClient } = require("@prisma/client");

const fail = (msg) => { console.error(`✗ ${msg}`); process.exitCode = 1; };
const pass = (msg) => console.log(`✓ ${msg}`);

(async () => {
  if (!process.argv.includes("--skip-deploy")) {
    const npx = process.platform === "win32" ? "npx.cmd" : "npx";
    const run = spawnSync(npx, ["prisma", "migrate", "deploy"], { stdio: "inherit", shell: process.platform === "win32" });
    if (run.status !== 0) { fail("prisma migrate deploy failed"); return; }
  }

  const dir = path.join(__dirname, "..", "..", "prisma", "migrations");
  const expected = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.$queryRawUnsafe(`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`);
    const applied = new Set(rows.filter((r) => r.finished_at && !r.rolled_back_at).map((r) => r.migration_name));
    const failed = rows.filter((r) => !r.finished_at && !r.rolled_back_at).map((r) => r.migration_name);
    const missing = expected.filter((name) => !applied.has(name));
    const unknown = [...applied].filter((name) => !expected.includes(name));
    if (failed.length) fail(`failed migrations: ${failed.join(", ")}`);
    if (missing.length) fail(`not applied: ${missing.join(", ")}`);
    if (unknown.length) fail(`applied but not in this checkout (drift): ${unknown.join(", ")}`);
    if (!failed.length && !missing.length && !unknown.length) pass(`all ${expected.length} migrations applied`);

    const triggers = await prisma.$queryRawUnsafe(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('audit_log_append_only', 'platform_audit_log_append_only')`);
    const names = new Set(triggers.map((t) => t.tgname));
    for (const name of ["audit_log_append_only", "platform_audit_log_append_only"]) {
      if (names.has(name)) pass(`trigger ${name} present`);
      else fail(`trigger ${name} missing`);
    }

    // Behavioural check inside a rolled-back transaction: the triggers must refuse UPDATE and DELETE.
    for (const table of ["AuditLog", "PlatformAuditLog"]) {
      for (const verb of ["UPDATE", "DELETE"]) {
        const sql = verb === "UPDATE" ? `UPDATE "${table}" SET "action" = "action" WHERE "id" = (SELECT "id" FROM "${table}" LIMIT 1)` : `DELETE FROM "${table}" WHERE "id" = (SELECT "id" FROM "${table}" LIMIT 1)`;
        const count = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${table}"`);
        if (count[0].n === 0) { console.log(`- ${table} is empty; ${verb} refusal not exercised`); continue; }
        let refused = false;
        try {
          await prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe(sql); throw new Error("__rollback__"); });
        } catch (err) {
          refused = !String(err && err.message).includes("__rollback__");
        }
        if (refused) pass(`${table} refuses ${verb}`);
        else fail(`${table} allowed ${verb} (append-only trigger not enforcing)`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
})().catch((err) => { fail(err instanceof Error ? err.message : String(err)); });

const { loadEnvConfig } = require("@next/env");
const { PrismaClient } = require("@prisma/client");
const { spawnSync } = require("node:child_process");

loadEnvConfig(process.cwd());
const sourceUrl = new URL(process.env.DATABASE_URL || "");
if (!["localhost", "127.0.0.1", "::1"].includes(sourceUrl.hostname) || sourceUrl.pathname !== "/fitness_db") {
  throw new Error("Isolated Playwright runner requires local fitness_db as its source database.");
}
const isolatedName = "fitness_e2e";
const adminUrl = new URL(sourceUrl);
adminUrl.pathname = "/postgres";
adminUrl.searchParams.delete("connection_limit");
adminUrl.searchParams.delete("pool_timeout");
const admin = new PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
const quote = (value) => `"${value.replaceAll('"', '""')}"`;

(async () => {
  let created = false;
  try {
    const present = await admin.$queryRaw`SELECT 1 FROM pg_database WHERE datname = ${isolatedName}`;
    if (present.length) throw new Error("Refusing to overwrite existing fitness_e2e database.");
    const connections = await admin.$queryRaw`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = 'fitness_db' AND pid <> pg_backend_pid()`;
    if (connections[0].count !== 0) throw new Error(`Refusing template clone: fitness_db has ${connections[0].count} other connection(s). Stop only your local app, then retry; this runner will not disconnect them.`);
    await admin.$executeRawUnsafe(`CREATE DATABASE ${quote(isolatedName)} TEMPLATE ${quote("fitness_db")}`);
    created = true;
    const isolatedUrl = new URL(sourceUrl);
    isolatedUrl.pathname = `/${isolatedName}`;
    process.env.DATABASE_URL = isolatedUrl.toString();
    if (process.env.DIRECT_URL) {
      const direct = new URL(process.env.DIRECT_URL);
      direct.pathname = `/${isolatedName}`;
      process.env.DIRECT_URL = direct.toString();
    }
    process.env.PLAYWRIGHT_ISOLATED_DB = "1";
    const npx = process.platform === "win32" ? "npx.cmd" : "npx";
    const result = spawnSync(npx, ["playwright", "test", ...process.argv.slice(2)], { stdio: "inherit", env: process.env, shell: process.platform === "win32" });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    if (created) {
      const remaining = await admin.$queryRaw`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = ${isolatedName} AND pid <> pg_backend_pid()`;
      if (remaining[0].count === 0) {
        await admin.$executeRawUnsafe(`DROP DATABASE ${quote(isolatedName)}`);
        console.log("Verified disposable database fitness_e2e dropped.");
      } else {
        console.error(`fitness_e2e retained because ${remaining[0].count} connection(s) remain; inspect and drop it manually when safe.`);
        process.exitCode = 1;
      }
    }
    await admin.$disconnect();
  }
})().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await admin.$disconnect();
  process.exitCode = 1;
});

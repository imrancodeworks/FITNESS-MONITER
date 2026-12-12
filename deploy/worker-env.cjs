// Shared by deploy/ecosystem.config.cjs (PM2 cluster mode) and scripts/cluster-server.cjs
// (systemd / plain node). Decides how many web workers to run and splits the PostgreSQL
// connection budget between them, because Prisma's `connection_limit` is per process.
const fs = require("node:fs");
const os = require("node:os");

/** Reads KEY=VALUE lines from an env file (the systemd EnvironmentFile format). Missing file -> {}. */
function readEnvFile(path) {
  if (!path || !fs.existsSync(path)) return {};
  const out = {};
  for (const raw of fs.readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

/**
 * WEB_CONCURRENCY wins when set. Otherwise one worker per CPU, capped at 4: each worker
 * holds ~250-300 MB, so 4 is the most a 4 GB VPS should run next to PostgreSQL.
 */
function workerCount(env = process.env) {
  const explicit = Number.parseInt(env.WEB_CONCURRENCY ?? "", 10);
  if (Number.isFinite(explicit) && explicit > 0) return Math.min(explicit, 16);
  const cpus = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(cpus, 4));
}

/**
 * Gives each worker an equal share of the total pool so N workers never open more
 * connections than one process used to. Total = DB_POOL_TOTAL, else the URL's own
 * connection_limit (default 20). Each worker gets at least DB_POOL_MIN_PER_WORKER (5).
 */
function perWorkerDatabaseUrl(url, workers, env = process.env) {
  if (!url) return url;
  let parsed;
  try { parsed = new URL(url); } catch { return url; }
  const total = Number.parseInt(env.DB_POOL_TOTAL ?? parsed.searchParams.get("connection_limit") ?? "20", 10) || 20;
  const floor = Number.parseInt(env.DB_POOL_MIN_PER_WORKER ?? "5", 10) || 5;
  parsed.searchParams.set("connection_limit", String(Math.max(floor, Math.floor(total / Math.max(1, workers)))));
  if (!parsed.searchParams.has("pool_timeout")) parsed.searchParams.set("pool_timeout", "10");
  return parsed.toString();
}

/** Connections for company schemas (TENANT_SCHEMAS): one total budget, shared between the workers. */
function perWorkerCompanyConnections(workers, env = process.env) {
  const total = Number.parseInt(env.TENANT_CONNECTIONS_TOTAL ?? "60", 10) || 60;
  return String(Math.max(4, Math.floor(total / Math.max(1, workers))));
}

module.exports = { readEnvFile, workerCount, perWorkerDatabaseUrl, perWorkerCompanyConnections };

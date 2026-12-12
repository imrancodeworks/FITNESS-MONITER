#!/usr/bin/env node
// Runs the Next.js standalone server as N worker processes sharing one port (node:cluster).
// Used by deploy/systemd/gym-crm-web.service; PM2 users get the same via exec_mode "cluster".
//   WEB_CONCURRENCY=3 node scripts/cluster-server.cjs
// The app keeps no per-process state that must be shared: sessions are signed cookies and
// rate limits / idempotency keys live in PostgreSQL, so any worker can serve any request.
const cluster = require("node:cluster");
const path = require("node:path");
const { workerCount, perWorkerDatabaseUrl, perWorkerCompanyConnections } = require("../deploy/worker-env.cjs");

const SERVER = path.resolve(__dirname, "../.next/standalone/server.js");

if (cluster.isPrimary) {
  const workers = workerCount();
  const databaseUrl = perWorkerDatabaseUrl(process.env.DATABASE_URL, workers);
  const directUrl = process.env.DIRECT_URL ? perWorkerDatabaseUrl(process.env.DIRECT_URL, workers) : undefined;
  const perWorker = databaseUrl ? new URL(databaseUrl).searchParams.get("connection_limit") : "n/a";
  console.log(JSON.stringify({ level: "info", scope: "cluster", msg: "starting web workers", workers, connectionLimitPerWorker: perWorker, port: process.env.PORT }));

  const env = { ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}), ...(directUrl ? { DIRECT_URL: directUrl } : {}), TENANT_CONNECTIONS_PER_WORKER: perWorkerCompanyConnections(workers) };
  let shuttingDown = false;
  const recentCrashes = [];
  const fork = () => cluster.fork(env);
  for (let i = 0; i < workers; i += 1) fork();

  cluster.on("exit", (worker, code, signal) => {
    if (shuttingDown) return;
    const now = Date.now();
    recentCrashes.push(now);
    while (recentCrashes.length && now - recentCrashes[0] > 60_000) recentCrashes.shift();
    console.error(JSON.stringify({ level: "error", scope: "cluster", msg: "worker exited", pid: worker.process.pid, code, signal }));
    // A crash loop (bad build, missing env) must not spin forever: exit and let systemd restart with backoff.
    if (recentCrashes.length > workers * 3) {
      console.error(JSON.stringify({ level: "fatal", scope: "cluster", msg: "too many worker crashes in 60s; exiting" }));
      process.exit(1);
    }
    setTimeout(fork, 1000);
  });

  const stop = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const worker of Object.values(cluster.workers ?? {})) worker?.process.kill(signal);
    // Give in-flight requests time to finish, then force exit.
    setTimeout(() => process.exit(0), 10_000).unref();
    cluster.on("exit", () => { if (Object.keys(cluster.workers ?? {}).length === 0) process.exit(0); });
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
} else {
  // If the primary dies (SIGKILL, OOM), exit instead of lingering as an orphan holding the port.
  process.on("disconnect", () => process.exit(0));
  require(SERVER);
}

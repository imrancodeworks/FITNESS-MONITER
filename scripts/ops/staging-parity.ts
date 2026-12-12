/**
 * Staging ⇄ production parity check. Run on the staging host after each deploy:
 *
 *   npm run staging:parity                          # read-only checks
 *   npm run staging:parity -- --plan-rule-roundtrip # also proves 15 s plan-rule propagation (writes 2 audited rule changes)
 *
 * Requires the staging env file (DATABASE_URL, APP_BASE_URL behind the reverse
 * proxy, CRON_SECRET) and STAGING_PROBES=true in the web service's environment.
 * Proves, through the real proxy and cluster:
 *   1. TZ=Asia/Kolkata in this shell and in every web worker
 *   2. the cluster runs ≥ 2 workers (distinct pids answer through the proxy)
 *   3. TRUSTED_PROXY_HOPS is right: a spoofed X-Forwarded-For is not believed
 *   4. all migrations applied, append-only audit triggers present
 *   5. RateLimit windows are shared by all workers (one 5-per-minute window, many pids)
 *   6. every worker converges on the same PlatformPlanRule fingerprint within the 15 s cache TTL
 * Exit 0 = parity, 1 = a check failed, 3 = usage.
 */
import { randomBytes } from "node:crypto";
import { loadEnvConfig } from "@next/env";

type Deep = {
  status: string;
  db: { migrationsApplied: number; migrationsFailed: number; auditTriggers: string[]; runtimeRole?: { auditTamperProof: boolean } };
  worker: { pid: number; tz: string | null; tzOffsetMinutes: number; planRules: { fingerprint: string; loadedAt: string | null } };
  request: { clientIpSeen: string | null };
  probe?: { limited: boolean };
};

let failures = 0;
const ok = (msg: string) => console.log(`✓ ${msg}`);
const bad = (msg: string) => { failures += 1; console.error(`✗ ${msg}`); };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<number> {
  loadEnvConfig(process.cwd(), false);
  const base = (process.env.APP_BASE_URL ?? "").replace(/\/+$/, "");
  const secret = process.env.CRON_SECRET?.trim();
  if (!base || !secret) { console.error("APP_BASE_URL and CRON_SECRET are required."); return 3; }
  const headers = { authorization: `Bearer ${secret}` };
  const deep = async (query = "", extra: Record<string, string> = {}): Promise<Deep> => {
    const res = await fetch(`${base}/api/health/deep${query}`, { headers: { ...headers, ...extra }, signal: AbortSignal.timeout(10_000) });
    if (res.status !== 200) throw new Error(`/api/health/deep → ${res.status}`);
    return (await res.json()) as Deep;
  };

  // 1. Time zone
  const localOffset = -new Date().getTimezoneOffset();
  if (process.env.TZ === "Asia/Kolkata" && localOffset === 330) ok("this shell runs with TZ=Asia/Kolkata");
  else bad(`this shell: TZ=${process.env.TZ ?? "(unset)"}, offset ${localOffset} min (want Asia/Kolkata, 330)`);

  // 2–3. Cluster workers and proxy trust (sample through the proxy)
  const samples: Deep[] = [];
  for (let i = 0; i < 24; i += 1) samples.push(await deep("", { "x-forwarded-for": "203.0.113.77" }));
  const pids = new Set(samples.map((s) => s.worker.pid));
  if (pids.size >= 2) ok(`cluster mode: ${pids.size} distinct workers answered through the proxy`);
  else bad(`only ${pids.size} worker answered in 24 requests — is scripts/cluster-server.cjs running with WEB_CONCURRENCY ≥ 2?`);
  const wrongTz = samples.filter((s) => s.worker.tzOffsetMinutes !== 330 || s.worker.tz !== "Asia/Kolkata");
  if (!wrongTz.length) ok("every sampled worker runs with TZ=Asia/Kolkata");
  else bad(`worker(s) ${[...new Set(wrongTz.map((s) => s.worker.pid))].join(", ")} are not on TZ=Asia/Kolkata (set Environment=TZ=Asia/Kolkata in the service)`);
  const seen = samples[0].request.clientIpSeen;
  const hops = Number(process.env.TRUSTED_PROXY_HOPS ?? "0");
  if (hops < 1) bad("TRUSTED_PROXY_HOPS is not set (≥ 1 behind a reverse proxy), so client IPs and per-IP rate limits are blind");
  else if (seen === "203.0.113.77") bad("a spoofed X-Forwarded-For was believed — TRUSTED_PROXY_HOPS is higher than the real number of proxies");
  else if (!seen) bad("the app could not resolve a client IP through the proxy — check that the proxy appends X-Forwarded-For");
  else ok(`proxy trust: spoofed X-Forwarded-For ignored, client IP resolved as ${seen} (TRUSTED_PROXY_HOPS=${hops})`);

  // 4. Schema integrity
  const first = samples[0];
  if (first.db.migrationsFailed === 0 && first.db.migrationsApplied > 0) ok(`${first.db.migrationsApplied} migrations applied, none failed`);
  else bad(`migrations: ${first.db.migrationsApplied} applied, ${first.db.migrationsFailed} failed`);
  for (const name of ["audit_log_append_only", "audit_log_block_truncate", "platform_audit_log_append_only", "platform_audit_log_block_truncate"]) {
    if (first.db.auditTriggers.includes(name)) ok(`trigger ${name} active`);
    else bad(`trigger ${name} missing`);
  }
  if (first.db.runtimeRole?.auditTamperProof) ok("runtime database role cannot disable or bypass the audit triggers");
  else bad("runtime database role is privileged (superuser / audit-table owner): see deploy/DATABASE_ROLES.md");

  // 5. Shared rate-limit window across workers
  const nonce = `parity-${randomBytes(6).toString("hex")}`;
  const probes: Deep[] = [];
  for (let i = 0; i < 12; i += 1) probes.push(await deep(`?probe=ratelimit&key=${nonce}`));
  if (probes.some((p) => !p.probe)) bad("rate-limit probe disabled — set STAGING_PROBES=true for the staging web service (never in production)");
  else {
    const limited = probes.filter((p) => p.probe!.limited).length;
    const probePids = new Set(probes.map((p) => p.worker.pid)).size;
    if (limited === 7 && probePids >= 2) ok(`one RateLimit window shared by ${probePids} workers (5 allowed, 7 refused)`);
    else bad(`rate-limit window not shared as expected: ${12 - limited} allowed / ${limited} refused across ${probePids} worker(s) (want 5 / 7 across ≥ 2)`);
  }

  // 6. Plan-rule cache convergence
  const fingerprints = new Set(samples.map((s) => s.worker.planRules.fingerprint));
  if (fingerprints.size === 1) ok("all sampled workers report the same plan-rule fingerprint");
  else bad(`workers disagree on plan rules (${fingerprints.size} fingerprints) — longer than the 15 s cache TTL?`);

  if (process.argv.includes("--plan-rule-roundtrip")) {
    const { prisma } = await import("../../src/backend/prisma");
    const { savePlanRule, ensurePlanRules } = await import("../../src/backend/plan-rules");
    const { PLAN_CATALOG } = await import("../../src/shared/plan-catalog");
    const { planCatalogFingerprint } = await import("../../src/backend/ops-health");
    const operator = await prisma.platformAdmin.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true, email: true } });
    if (!operator) bad("no active platform admin to attribute the round-trip rule change to");
    else {
      await ensurePlanRules(true);
      const hadRule = Boolean(await prisma.platformPlanRule.findUnique({ where: { planTier: "STARTER" } }));
      const s = PLAN_CATALOG.STARTER;
      const original = { maxActiveMembers: s.maxActiveMembers, maxStaffUsers: s.maxStaffUsers, monthlyInr: s.monthlyInr, features: [...s.features], rateLimits: { ...s.rateLimits }, applyToExistingGyms: false };
      const converge = async (label: string) => {
        await ensurePlanRules(true);
        const want = planCatalogFingerprint();
        const deadline = Date.now() + 25_000;
        while (Date.now() < deadline) {
          const round = await Promise.all(Array.from({ length: 12 }, () => deep()));
          if (round.every((r) => r.worker.planRules.fingerprint === want)) return ok(`${label}: every worker picked up the rule within ${Math.round((25_000 - (deadline - Date.now())) / 1000)} s`);
          await sleep(1_000);
        }
        bad(`${label}: workers did not converge within 25 s`);
      };
      try {
        await savePlanRule("STARTER", { ...original, monthlyInr: original.monthlyInr + 1 }, operator, null);
        await converge("plan-rule change");
      } finally {
        if (hadRule) await savePlanRule("STARTER", original, operator, null);
        else await savePlanRule("STARTER", null, operator, null);
        await converge("plan-rule restore");
        await prisma.$disconnect();
      }
    }
  }

  console.log(failures ? `\n${failures} parity check(s) failed.` : "\nStaging matches production topology.");
  return failures ? 1 : 0;
}

main().then((code) => process.exit(code), (err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });

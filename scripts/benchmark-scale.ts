import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:net";

loadEnvConfig(process.cwd());
const DATABASE_NAME = "fitness_scale_bench";
const REPORT_PATH = resolve("SCALABILITY_AND_E2E_REPORT.md");
const BATCH = 500;
const now = new Date();
const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const rangeStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
const stamp = (month: number, day: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + month, day, 9));
const chunks = <T>(values: T[], size = BATCH) => Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size));
function must(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) throw new Error("DATABASE_URL is required.");
const originalUrl = new URL(baseUrl);
const configuredDatabaseName = decodeURIComponent(originalUrl.pathname.slice(1));
must(configuredDatabaseName !== DATABASE_NAME, "Refusing to run when DATABASE_URL already targets the scale database.");
must(configuredDatabaseName === "fitness_db", "Expected the configured application database to remain fitness_db.");
const adminUrl = new URL(baseUrl); adminUrl.pathname = "/postgres";
const scaleUrlObject = new URL(baseUrl); scaleUrlObject.pathname = `/${DATABASE_NAME}`; scaleUrlObject.searchParams.set("connection_limit", "20");
const scaleUrl = scaleUrlObject.toString();
let created = false;
let server: ReturnType<typeof spawn> | undefined;
let serverPort = 0;
const report: string[] = ["# Scalability and E2E Report", "", `Run date: ${now.toISOString()}`, "", "## Disposable database", `- Database: \`${DATABASE_NAME}\` (created for this run and dropped in finally).`, "- Seed target: 15 gyms, 7,500 members, 10,000 memberships, 15,000 payments, 30,000 attendance, 3,000 expenses, 1,500 leads.", ""];
const appendReport = (text: string) => report.push(text);

function client(url: string) { return new PrismaClient({ datasources: { db: { url } } }); }
function elapsed(start: number) { return Number((performance.now() - start).toFixed(2)); }

async function createScaleDb() {
  const admin = client(adminUrl.toString());
  try {
    const existing = await admin.$queryRaw<Array<{ datname: string }>>`SELECT datname FROM pg_database WHERE datname = ${DATABASE_NAME}`;
    must(existing.length === 0, `${DATABASE_NAME} already exists. Inspect it before rerunning; the benchmark will not replace an existing database.`);
    await admin.$executeRawUnsafe(`CREATE DATABASE ${DATABASE_NAME}`);
    created = true;
  } finally { await admin.$disconnect(); }
}

async function migrateScaleDb() {
  console.log("=== Fresh throwaway DB: prisma migrate deploy (19 migrations) ===");
  const prismaCli = resolve("node_modules/prisma/build/index.js");
  must(existsSync(prismaCli), "Could not find the local Prisma CLI bundle.");
  const env = { ...process.env, DATABASE_URL: scaleUrl, DIRECT_URL: scaleUrl };
  const result = spawnSync(process.execPath, [prismaCli, "migrate", "deploy"], { env, stdio: "inherit" });
  must(result.status === 0, `prisma migrate deploy exited ${result.status ?? result.error?.message}`);
}

async function seed(db: PrismaClient) {
  console.log("=== Seeding 15 tenant fixtures ===");
  const gyms = Array.from({ length: 15 }, (_, i) => ({ id: randomUUID(), name: `Scale Gym ${String(i + 1).padStart(2, "0")}`, slug: `scale-bench-gym-${i + 1}`, branchCode: `SB-${i + 1}`, isActive: true }));
  await db.gym.createMany({ data: gyms });
  const users = gyms.map((gym, i) => ({ id: randomUUID(), gymId: gym.id, name: `Scale Manager ${i + 1}`, email: `scale-manager-${i + 1}@benchmark.invalid`, password: "benchmark-only-hash", role: "BRANCH_MANAGER" as const }));
  await db.user.createMany({ data: users });
  const managerByGym = new Map(users.map((user) => [user.gymId, user]));
  const plans = gyms.map((gym, i) => ({ id: randomUUID(), gymId: gym.id, name: "Monthly", durationMonths: 1, fee: 1000 + i }));
  await db.membershipPlan.createMany({ data: plans });
  await db.setting.createMany({ data: gyms.flatMap((gym) => [
    { gymId: gym.id, key: "profit_loss_erp", value: "true" }, { gymId: gym.id, key: "micro_pos", value: "true" },
    { gymId: gym.id, key: "leads_board", value: "true" }, { gymId: gym.id, key: "retention_radar", value: "true" },
  ]) });
  const members: Array<{ id: string; gymId: string; memberId: string; fullName: string; phoneNumber: string; createdAt: Date }> = [];
  for (let gi = 0; gi < gyms.length; gi++) for (let mi = 0; mi < 500; mi++) {
    const id = randomUUID(); members.push({ id, gymId: gyms[gi]!.id, memberId: `SB${gi + 1}-${String(mi + 1).padStart(4, "0")}`, fullName: `Scale Member ${gi + 1}-${mi + 1}`, phoneNumber: `9${String(gi + 1).padStart(2, "0")}${String(mi + 1).padStart(7, "0")}`, createdAt: stamp(-11 + (mi % 12), (mi % 27) + 1) });
  }
  for (const batch of chunks(members)) await db.member.createMany({ data: batch });
  const planByGym = new Map(plans.map((plan) => [plan.gymId, plan]));
  const memberships: Array<{ id: string; gymId: string; memberId: string; planId: string; startDate: Date; endDate: Date; fee: number; idempotencyKey: string }> = [];
  const memberByGym = new Map<string, typeof members>();
  for (const gym of gyms) memberByGym.set(gym.id, members.filter((member) => member.gymId === gym.id));
  for (let i = 0; i < 10_000; i++) {
    const gym = gyms[i % 15]!; const pool = memberByGym.get(gym.id)!; const member = pool[Math.floor(i / 15) % 500]!;
    const startDate = stamp(-11 + (i % 12), 1); memberships.push({ id: randomUUID(), gymId: gym.id, memberId: member.id, planId: planByGym.get(gym.id)!.id, startDate, endDate: stamp(-11 + (i % 12), 28), fee: 1000 + (i % 500), idempotencyKey: `scale-membership-${i}` });
  }
  for (const batch of chunks(memberships)) await db.membership.createMany({ data: batch });
  const membershipById = memberships;
  const payments: Array<{ id: string; gymId: string; memberId: string; amount: number; date: Date; method: string; recordedById: string; idempotencyKey: string }> = [];
  for (let i = 0; i < 15_000; i++) {
    const gym = gyms[i % 15]!; const pool = memberByGym.get(gym.id)!; const member = pool[Math.floor(i / 15) % 500]!; const manager = managerByGym.get(gym.id)!;
    payments.push({ id: randomUUID(), gymId: gym.id, memberId: member.id, amount: 750 + (i % 250), date: stamp(-11 + (i % 12), (i % 27) + 1), method: "CASH", recordedById: manager.id, idempotencyKey: `scale-payment-${i}` });
  }
  for (const batch of chunks(payments)) await db.payment.createMany({ data: batch });
  const allocations = membershipById.map((membership, i) => ({ id: randomUUID(), membershipId: membership.id, paymentId: payments[i]!.id, amount: 700 }));
  for (const batch of chunks(allocations)) await db.paymentAllocation.createMany({ data: batch });
  const attendances: Array<{ id: string; gymId: string; memberId: string; checkIn: Date; date: string; verifiedStatus: string }> = [];
  for (let i = 0; i < 30_000; i++) {
    const gym = gyms[i % 15]!; const member = memberByGym.get(gym.id)![Math.floor(i / 15) % 500]!; const date = stamp(-5 + (i % 180) / 30 | 0, (i % 27) + 1); const dateKey = `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,"0")}-${String(date.getUTCDate()).padStart(2,"0")}`;
    attendances.push({ id: randomUUID(), gymId: gym.id, memberId: member.id, checkIn: date, date: dateKey, verifiedStatus: "ALLOWED" });
  }
  for (const batch of chunks(attendances)) await db.attendance.createMany({ data: batch });
  const expenses = Array.from({ length: 3_000 }, (_, i) => { const gym=gyms[i%15]!; return { id: randomUUID(), gymId: gym.id, category: (["RENT","ELECTRICITY_UTILITIES","EQUIPMENT_MAINTENANCE","MARKETING_ADS","CLEANING_SUPPLIES"] as const)[i%5]!, title: `Scale expense ${i+1}`, amount: 500+(i%500), paymentMode: "UPI" as const, expenseDate: stamp(-11+(i%12), (i%27)+1), recordedById: managerByGym.get(gym.id)!.id, idempotencyKey: `scale-expense-${i}` }; });
  for (const batch of chunks(expenses)) await db.gymExpense.createMany({ data: batch });
  const posts = gyms.flatMap((gym) => Array.from({ length: 10 }, (_, i) => ({ id: randomUUID(), gymId: gym.id, title: `Campaign ${i+1}`, postUrl: `https://example.invalid/${gym.id}/${i}`, postedAt: stamp(-11+i%12, 10) })));
  await db.instagramPost.createMany({ data: posts });
  const postsByGym = new Map<string, typeof posts>(); for (const post of posts) postsByGym.set(post.gymId, [...(postsByGym.get(post.gymId) ?? []), post]);
  const leads = Array.from({ length: 1_500 }, (_, i) => { const gym=gyms[i%15]!; return { id: randomUUID(), gymId:gym.id, name:`Scale lead ${i+1}`, phone:`8${String(i+1).padStart(10,"0")}`, source:"INSTAGRAM_AD" as const, status:"NEW" as const, instagramPostId: postsByGym.get(gym.id)![Math.floor(i/15)%10]!.id, createdAt:stamp(-11+(i%12),(i%27)+1) }; });
  for (const batch of chunks(leads)) await db.lead.createMany({ data: batch });
  const audits = Array.from({ length: 1500 }, (_, i) => { const gym=gyms[i%15]!; return { id:randomUUID(), gymId:gym.id, userId:managerByGym.get(gym.id)!.id, actorRole:"BRANCH_MANAGER", action:"SCALE_BENCH_FIXTURE", entity:"Member", entityId:members[i*5]!.id, details:"{}", createdAt:stamp(-11+(i%12),(i%27)+1) }; });
  for (const batch of chunks(audits)) await db.auditLog.createMany({ data: batch });
  await db.$executeRawUnsafe("ANALYZE");
  const expected = { gyms: 15, members: 7500, memberships: 10000, payments: 15000, attendance: 30000, expenses: 3000, leads: 1500 };
  const actual = {
    gyms: await db.gym.count({ where: { id: { in: gyms.map((g) => g.id) } } }), members: await db.member.count({ where: { gymId: { in: gyms.map((g) => g.id) } } }),
    memberships: await db.membership.count({ where: { gymId: { in: gyms.map((g) => g.id) } } }), payments: await db.payment.count({ where: { gymId: { in: gyms.map((g) => g.id) } } }),
    attendance: await db.attendance.count({ where: { gymId: { in: gyms.map((g) => g.id) } } }), expenses: await db.gymExpense.count({ where: { gymId: { in: gyms.map((g) => g.id) } } }), leads: await db.lead.count({ where: { gymId: { in: gyms.map((g) => g.id) } } }),
  };
  console.log(`Seed counts: ${JSON.stringify(actual)}`); appendReport(`- Seeded counts: \`${JSON.stringify(actual)}\`.`);
  must(JSON.stringify(actual) === JSON.stringify(expected), `Seed count mismatch: ${JSON.stringify(actual)}`);
  return { gyms, users, members };
}

const explainQueries = [
  ["Dashboard KPIs & Money-Lost", `SELECT p."id" FROM "Payment" p WHERE p."gymId"=$1::text AND p."isReversed"=false AND p."date">=$2::timestamptz AND p."date"<$3::timestamptz UNION ALL SELECT s."id" FROM "PosSale" s WHERE s."gymId"=$1::text AND s."isReversed"=false AND s."soldAt">=$2::timestamptz AND s."soldAt"<$3::timestamptz`],
  ["3-Day Absence Radar", `SELECT m."id", MAX(a."checkIn") AS last_visit FROM "Member" m LEFT JOIN "Attendance" a ON a."memberId"=m."id" AND a."gymId"=m."gymId" WHERE m."gymId"=$1::text AND m."isArchived"=false GROUP BY m."id" HAVING MAX(a."checkIn") < now() - interval '3 days' OR MAX(a."checkIn") IS NULL`],
  ["Unpaid / Partially-Paid Paginated", `SELECT m."id", m."endDate", mem."memberId", mem."fullName", COALESCE(paid.amount,0) AS collected FROM "Membership" m JOIN "Member" mem ON mem."id"=m."memberId" AND mem."gymId"=m."gymId" LEFT JOIN (SELECT a."membershipId", SUM(a."amount") AS amount FROM "PaymentAllocation" a JOIN "Payment" p ON p."id"=a."paymentId" AND p."gymId"=$1::text AND p."isReversed"=false WHERE EXISTS (SELECT 1 FROM "Membership" scoped WHERE scoped."id"=a."membershipId" AND scoped."gymId"=$1::text) GROUP BY a."membershipId") paid ON paid."membershipId"=m."id" WHERE m."gymId"=$1::text ORDER BY m."endDate" DESC LIMIT 50`],
  ["Attendance Traffic Chart", `SELECT a."date", COUNT(*) FROM "Attendance" a WHERE a."gymId"=$1::text AND a."checkIn">=$2::timestamptz AND a."checkIn"<$3::timestamptz GROUP BY a."date" ORDER BY a."date"`],
  ["Instagram ROI Aggregation", `SELECT p."id", COUNT(l."id") AS lead_count FROM "InstagramPost" p LEFT JOIN "Lead" l ON l."gymId"=p."gymId" AND l."instagramPostId"=p."id" WHERE p."gymId"=$1::text GROUP BY p."id" ORDER BY p."id" LIMIT 100`],
  ["Monthly P&L Trend + Expense Breakdown", `WITH pay AS (SELECT date_trunc('month',p."date" AT TIME ZONE 'Asia/Kolkata') AS m,SUM(p."amount") AS revenue FROM "Payment" p WHERE p."gymId"=$1::text AND p."isReversed"=false AND p."date">=$2::timestamptz AND p."date"<$3::timestamptz GROUP BY 1), exp AS (SELECT date_trunc('month',e."expenseDate" AT TIME ZONE 'Asia/Kolkata') AS m,e."category",SUM(e."amount") AS amount FROM "GymExpense" e WHERE e."gymId"=$1::text AND e."isReversed"=false AND e."expenseDate">=$2::timestamptz AND e."expenseDate"<$3::timestamptz GROUP BY 1,e."category") SELECT pay.m,pay.revenue,exp."category",exp.amount FROM pay LEFT JOIN exp USING(m) ORDER BY pay.m`],
  ["Members + Audit Log Paginated Viewer", `SELECT "id","createdAt" FROM "Member" WHERE "gymId"=$1::text AND "isArchived"=false UNION ALL SELECT "id","createdAt" FROM "AuditLog" WHERE "gymId"=$1::text ORDER BY "createdAt" DESC LIMIT 50`],
] as const;

function walkPlan(node: any, acc: Array<{ node: string; relation?: string; actual: number; estimated: number }>) {
  acc.push({ node: String(node["Node Type"]), relation: node["Relation Name"], actual: Number(node["Actual Total Time"] ?? 0), estimated: Number(node["Plan Rows"] ?? 0) });
  for (const child of node.Plans ?? []) walkPlan(child, acc);
}

async function explain(db: PrismaClient, gymId: string) {
  console.log("=== EXPLAIN (ANALYZE, BUFFERS) for seven workload queries ===");
  const largeRelations = new Set(["Member", "Payment", "Membership", "Attendance", "GymExpense", "Lead", "AuditLog"]);
  const outcomes: string[] = [];
  for (const [name, sql] of explainQueries) {
    const raw = await db.$queryRawUnsafe<any[]>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, gymId, rangeStart, monthStart);
    const explain = raw[0]?.["QUERY PLAN"]?.[0]; must(explain, `${name}: PostgreSQL returned no plan.`);
    console.log(`\n--- ${name} ---\n${JSON.stringify(explain, null, 2)}`);
    const nodes: Array<{ node: string; relation?: string; actual: number; estimated: number }> = []; walkPlan(explain.Plan, nodes);
    const indexed = nodes.some((node) => node.node.includes("Index Scan") || node.node === "Bitmap Heap Scan" || node.node === "Bitmap Index Scan");
    const badSeq = nodes.filter((node) => node.node === "Seq Scan" && node.relation && largeRelations.has(node.relation) && node.estimated > 1000);
    const total = Number(explain["Execution Time"] ?? 0);
    const status = indexed && !badSeq.length && total < 50 ? "PASS" : "FAIL";
    console.log(`${status} ${name}: ${total.toFixed(2)} ms; index=${indexed}; large-table-seq=${badSeq.map((n) => n.relation).join(",") || "none"}`);
    outcomes.push(`${status} ${name}: ${total.toFixed(2)} ms; index scan=${indexed}; large-table sequential scans=${badSeq.map((n)=>n.relation).join(",") || "none"}`);
  }
  appendReport(`## Seven real-scale EXPLAIN plans\n\n${outcomes.map((x) => `- ${x}`).join("\n")}\n`);
  must(outcomes.every((row) => row.startsWith("PASS")), "At least one EXPLAIN workload failed the index/50 ms target.");
}

async function freePort(): Promise<number> { return new Promise((resolvePort, reject) => { const listener=createServer(); listener.once("error",reject); listener.listen(0,"127.0.0.1",()=>{ const address=listener.address(); if (!address || typeof address === "string") return reject(new Error("No benchmark port")); const port=address.port; listener.close((error)=>error?reject(error):resolvePort(port)); }); }); }
function percentile(samples: number[], pct: number) { const sorted=[...samples].sort((a,b)=>a-b); return sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*pct)-1)] ?? 0; }

async function loadTest(db: PrismaClient, fixture: Awaited<ReturnType<typeof seed>>) {
  const standalone = resolve(".next/standalone/server.js"); must(existsSync(standalone), "Build .next/standalone/server.js before running test:scale.");
  const gym = fixture.gyms[0]!; const user = fixture.users[0]!;
  serverPort = await freePort();
  const metricsPath = `/__bench_metrics_${randomUUID()}`;
  const hookPath = resolve("scripts/benchmark-memory-hook.cjs").replace(/\\/g, "/");
  const requireArg = `--require="${hookPath}"`;
  const env = { ...process.env, DATABASE_URL: scaleUrl, DIRECT_URL: scaleUrl, PORT: String(serverPort), HOSTNAME: "127.0.0.1", BENCH_METRICS_PATH: metricsPath, NODE_ENV: "production", NODE_OPTIONS: [process.env.NODE_OPTIONS, requireArg].filter(Boolean).join(" ") };
  // BENCH_WORKERS>1 runs the production cluster launcher (scripts/cluster-server.cjs), which splits connection_limit=20 between workers.
  const benchWorkers = Math.max(1, Number.parseInt(process.env.BENCH_WORKERS ?? "1", 10) || 1);
  const entry = benchWorkers > 1 ? resolve("scripts/cluster-server.cjs") : standalone;
  if (benchWorkers > 1) Object.assign(env, { WEB_CONCURRENCY: String(benchWorkers) });
  console.log(`=== Standalone HTTP load test: port ${serverPort}, workers=${benchWorkers}, connection_limit=20 total ===`);
  const spawned = spawn(process.execPath, [entry], { env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] }); server = spawned;
  let serverLog = ""; spawned.stdout?.on("data", (b) => { serverLog += String(b); if (serverLog.length > 6000) serverLog = serverLog.slice(-6000); }); spawned.stderr?.on("data", (b) => { serverLog += String(b); if (serverLog.length > 6000) serverLog = serverLog.slice(-6000); });
  const origin = `http://127.0.0.1:${serverPort}`;
  const expires = new Date(Date.now()+60*60*1000);
  // Reuse the application's JWT implementation and local session secret.
  const { encrypt } = await import("../src/backend/session");
  const session = await encrypt({ userId: user.id, role: "BRANCH_MANAGER", sv: 0, expires: expires.toISOString() });
  const cookie = `session=${session}`;
  const deadline = Date.now()+60_000;
  let ready = false;
  while (Date.now()<deadline && spawned.exitCode===null) { try { const response=await fetch(`${origin}/api/health`); if (response.ok) { ready=true; break; } } catch {} await new Promise((r)=>setTimeout(r,500)); }
  must(ready, `Standalone server failed readiness. ${serverLog}`);
  const routes = ["/api/health", "/", "/members?page=1", "/retention", "/reports/profit-loss", `/join/${gym.slug}`];
  console.log("=== Warm each route on every worker before the measured 300-request run ===");
  // Warm every worker: the cluster hands connections out round-robin, so send enough parallel
  // rounds that each long-lived worker has rendered each route before measurement starts.
  const warmRounds = Math.max(1, Number.parseInt(process.env.BENCH_WORKERS ?? "1", 10) || 1) * 3;
  for (const route of routes) {
    const responses = await Promise.all(Array.from({ length: warmRounds }, () => fetch(`${origin}${route}`, { headers: { cookie }, redirect: "manual" })));
    for (const response of responses) {
      await response.arrayBuffer();
      must(response.status < 500, `Route warm-up failed for ${route}: HTTP ${response.status}`);
    }
  }
  const requests = Array.from({ length: 300 }, (_, i) => {
    const route = routes[i%routes.length]!;
    return { route, headers: { cookie } };
  });
  let cursor=0; const latencies: number[]=[]; const statuses: number[]=[]; const routeLatencies = new Map<string, number[]>(); let peakRss=0; let peakHeap=0; let peakActive=0;
  const metricsPoll = (async()=>{ while (cursor<requests.length || statuses.length<requests.length) {
    try { const res=await fetch(`${origin}${metricsPath}`); if(res.ok){ const m=await res.json() as {rss:number;heapUsed:number}; peakRss=Math.max(peakRss,m.rss); peakHeap=Math.max(peakHeap,m.heapUsed); } } catch {}
    try { const active=await db.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM pg_stat_activity WHERE datname = ${DATABASE_NAME} AND state='active'`; peakActive=Math.max(peakActive,Number(active[0]?.count??0)); } catch {}
    await new Promise((r)=>setTimeout(r,100));
    if (statuses.length>=requests.length) break;
  } })();
  await Promise.all(Array.from({ length: 30 }, async()=>{ while(true){ const i=cursor++; if(i>=requests.length) return; const req=requests[i]!; const start=performance.now(); let latency=0; try { const response=await fetch(`${origin}${req.route}`,{headers:req.headers,redirect:"manual"}); statuses.push(response.status); await response.arrayBuffer(); latency=elapsed(start); latencies.push(latency); } catch { statuses.push(599); latency=elapsed(start); latencies.push(latency); } const values=routeLatencies.get(req.route)??[];values.push(latency);routeLatencies.set(req.route,values); } }));
  await metricsPoll;
  const failures=statuses.filter((status)=>status>=500).length;
  const p50=percentile(latencies,.50); const p95=percentile(latencies,.95); const p99=percentile(latencies,.99);
  const errorRate = statuses.length ? failures / statuses.length * 100 : 100;
  console.log(`HTTP requests=${statuses.length}; 5xx=${failures}; error_rate=${errorRate.toFixed(2)}%; p50=${p50.toFixed(1)}ms; p95=${p95.toFixed(1)}ms; p99=${p99.toFixed(1)}ms; peak RSS=${(peakRss/1024/1024).toFixed(1)} MiB; peak heap=${(peakHeap/1024/1024).toFixed(1)} MiB; peak active PostgreSQL connections=${peakActive}`);
  const perRoute = [...routeLatencies].map(([route, values]) => `${route} p50=${percentile(values,.50).toFixed(1)}ms/p95=${percentile(values,.95).toFixed(1)}ms/p99=${percentile(values,.99).toFixed(1)}ms`).join("; "); console.log(`Per-route latency (p50/p95/p99): ${perRoute}`);
  appendReport(`## Standalone server concurrency\n\n- Requests: ${statuses.length}, 30 concurrent users, ${process.env.BENCH_WORKERS ?? "1"} web worker(s); 5xx: ${failures} (${errorRate.toFixed(2)}%).\n- Overall latency: p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, p99 ${p99.toFixed(1)} ms.\n- Per-route p50/p95/p99: ${perRoute}.\n- Peak server RSS: ${(peakRss/1024/1024).toFixed(1)} MiB; heap: ${(peakHeap/1024/1024).toFixed(1)} MiB.\n- Peak active PostgreSQL connections: ${peakActive} (pool limit 20).\n`);
  must(statuses.length >= 200 && failures === 0, `Load gate failed: ${failures} 5xx out of ${statuses.length} responses.`);
  must(peakRss > 0 && peakHeap > 0, "Standalone process memory sampling returned no data.");
  must(peakActive <= 22, `Connection pool bound failed: observed ${peakActive} active connections.`);
  must(p95 < 500, `Mixed-route latency gate failed: p95=${p95.toFixed(1)}ms; target is under 500ms.`);
  console.log("Scale HTTP load test: PASS");
}

async function main() {
  const started=performance.now();
  try {
    await createScaleDb(); await migrateScaleDb();
    const db=client(scaleUrl);
    try {
      const fixture=await seed(db); const gymId=fixture.gyms[0]!.id;
      await explain(db,gymId); await loadTest(db,fixture);
    } finally { await db.$disconnect(); }
  } finally {
    if (server && server.exitCode===null) { server.kill("SIGTERM"); await new Promise<void>((done)=>{ const timeout=setTimeout(()=>{if(server && server.exitCode===null) server.kill("SIGKILL"); done();},5000); server?.once("exit",()=>{clearTimeout(timeout);done();}); }); }
    if (created) {
      const admin=client(adminUrl.toString());
      try {
        await admin.$queryRaw`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${DATABASE_NAME} AND pid <> pg_backend_pid()`;
        await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE_NAME}`);
        const remaining=await admin.$queryRaw<Array<{datname:string}>>`SELECT datname FROM pg_database WHERE datname=${DATABASE_NAME}`;
        must(remaining.length===0,"Benchmark database was not dropped.");
        console.log(`Cleanup: ${DATABASE_NAME} dropped; .env DATABASE_URL still targets ${configuredDatabaseName}.`);
        appendReport(`\n## Cleanup\n\n- Database \`${DATABASE_NAME}\` dropped: verified.\n- Configured \`.env\` target: \`${configuredDatabaseName}\`.\n- Total elapsed: ${elapsed(started).toFixed(1)} ms.\n`);
      } finally { await admin.$disconnect(); }
    }
    const { writeFileSync }=await import("node:fs"); writeFileSync(REPORT_PATH,`${report.join("\n")}\n`,"utf8");
  }
}

main().catch((error)=>{ console.error(error); process.exitCode=1; });


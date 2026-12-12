/**
 * Load and isolation test: several companies, many members, everyone busy at once.
 * ONLY against a throwaway database. Needs a built app already running with TENANT_SCHEMAS=1.
 *   LOAD_URL=http://127.0.0.1:8891 npx tsx scripts/load-companies.ts seed
 *   LOAD_URL=http://127.0.0.1:8891 npx tsx scripts/load-companies.ts run
 */
import { loadEnvConfig } from "@next/env";
import { readFileSync, writeFileSync } from "node:fs";

const COMPANIES = Number(process.env.LOAD_COMPANIES ?? 10);
const MEMBERS = Number(process.env.LOAD_MEMBERS ?? 500);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 50);
const PAGE_REQUESTS = Number(process.env.LOAD_PAGES ?? 1500);
const PUNCHES = Number(process.env.LOAD_PUNCHES ?? 200);
const FILE = process.env.LOAD_FILE ?? "load-companies.json";

interface Company { n: number; schema: string; gymId: string; ownerId: string; serial: string; key: string }

async function seed() {
  const { controlDb } = await import("../src/backend/prisma");
  const { prisma: db } = await import("../src/backend/prisma");
  const { claimCompanySchema } = await import("../src/backend/tenancy/registry");
  const { claimLoginEmail } = await import("../src/backend/tenancy/directory");
  const { runInCompany } = await import("../src/backend/tenancy/context");
  const { provisionTenant } = await import("../src/backend/tenant-provisioning");
  const companies: Company[] = [];
  const today = Date.now();
  for (let n = 0; n < COMPANIES; n++) {
    const schema = await claimCompanySchema();
    const email = `load-owner-${n}@example.test`;
    await claimLoginEmail(email, schema);
    const { gymId = "" } = await runInCompany(schema, () => provisionTenant({ name: `Load Gym ${n}`, slug: `load-gym-${n}`, ownerEmail: email, ownerName: `Owner ${n}`, tier: "enterprise", password: "Load-test-password-1" }));
    await runInCompany(schema, async () => {
    await db.gym.update({ where: { id: gymId }, data: { subscriptionStatus: "ACTIVE", subscriptionEndsAt: new Date(today + 90 * 86_400_000) } });
    await db.user.updateMany({ data: { mustChangePassword: false } });
    await db.setting.upsert({ where: { gymId_key: { gymId, key: "biometric_sync" } }, create: { gymId, key: "biometric_sync", value: "true" }, update: { value: "true" } });
    const plan = await db.membershipPlan.findFirstOrThrow({ where: { gymId } });
    // Every member's name carries the company number, so a leak across companies is visible.
    await db.member.createMany({ data: Array.from({ length: MEMBERS }, (_, i) => ({ id: `c${n}-m${i}`, gymId, memberId: `C${n}-${i}`, biometricId: String(i + 1), fullName: `ZZ${n}ZZ Member ${i}`, phoneNumber: `9${String(n).padStart(3, "0")}${String(i).padStart(6, "0")}` })) });
    await db.membership.createMany({ data: Array.from({ length: MEMBERS }, (_, i) => ({ gymId, memberId: `c${n}-m${i}`, planId: plan.id, fee: 1000, startDate: new Date(today - 10 * 86_400_000), endDate: new Date(today + 20 * 86_400_000) })) });
    const serial = `LOAD${n}`, key = `load-device-key-${n}-0123456789abcdef`;
    await db.biometricDevice.create({ data: { gymId, serialNumber: serial, deviceName: "Door", secretKey: key } });
    const owner = await db.user.findFirstOrThrow({ where: { email } });
    companies.push({ n, schema, gymId, ownerId: owner.id, serial, key });
    });
    console.log(`company ${n + 1}/${COMPANIES} ready: ${MEMBERS} members`);
  }
  writeFileSync(FILE, JSON.stringify(companies));
  await controlDb.$disconnect();
}

async function run() {
  const base = process.env.LOAD_URL ?? "http://127.0.0.1:8891";
  const { encrypt, SESSION_COOKIE } = await import("../src/backend/session");
  const { controlDb } = await import("../src/backend/prisma");
  const companies = JSON.parse(readFileSync(FILE, "utf8")) as Company[];
  const cookies = await Promise.all(companies.map(async (c) => `${SESSION_COOKIE}=${await encrypt({ userId: c.ownerId, role: "BRANCH_MANAGER", sv: 0, expires: new Date(Date.now() + 86_400_000).toISOString(), company: c.schema })}`));
  const times: Record<string, number[]> = {};
  const problems: string[] = [];
  let leaks = 0;

  async function timed(kind: string, request: () => Promise<Response>, check: (body: string, status: number) => string | null) {
    const start = performance.now();
    try {
      const res = await request();
      const body = await res.text();
      const problem = check(body, res.status);
      if (problem) problems.push(`${kind}: ${problem}`);
    } catch (err) {
      problems.push(`${kind}: ${err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err)}`);
    }
    (times[kind] ??= []).push(performance.now() - start);
  }

  const paths = ["/", "/members", "/expiring-soon", "/unpaid", "/payments", "/attendance"];
  const page = (i: number) => {
    const c = companies[i % companies.length]!;
    const path = paths[Math.floor(i / companies.length) % paths.length]!;
    return timed(`page ${path}`, () => fetch(base + path, { headers: { cookie: cookies[c.n]! }, redirect: "manual" }), (body, status) => {
      if (status !== 200) return `HTTP ${status}`;
      const others = [...body.matchAll(/ZZ(\d+)ZZ/g)].filter((m) => Number(m[1]) !== c.n);
      if (others.length) { leaks += others.length; return `company ${c.n} saw another company's member`; }
      return body.includes("We hit a snag") ? "error screen" : null;
    });
  };
  // One punch per member, all companies' doors at once.
  const stamp = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
  const punch = (i: number) => {
    const c = companies[i % companies.length]!;
    const pin = String(Math.floor(i / companies.length) + 1);
    return timed("door punch", () => fetch(`${base}/api/hardware/punch`, { method: "POST", headers: { "x-device-serial": c.serial, authorization: `Bearer ${c.key}`, "content-type": "application/json" }, body: JSON.stringify({ punches: [{ pin, timestamp: stamp }] }) }), (body, status) =>
      status !== 200 ? `HTTP ${status}` : body.includes(`"memberId":"c${c.n}-m${Number(pin) - 1}"`) ? null : `company ${c.n} pin ${pin}: ${body.slice(0, 160)}`);
  };

  const queue: (() => Promise<void>)[] = [];
  const punchTotal = PUNCHES * companies.length;
  for (let i = 0; i < Math.max(PAGE_REQUESTS, punchTotal); i++) {
    if (i < PAGE_REQUESTS) queue.push(() => page(i));
    if (i < punchTotal) queue.push(() => punch(i));
  }
  const started = Date.now();
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (next < queue.length) await queue[next++]!(); }));
  const seconds = (Date.now() - started) / 1000;

  console.log(`\n${queue.length} requests, ${CONCURRENCY} at a time, ${companies.length} companies: ${seconds.toFixed(1)}s (${(queue.length / seconds).toFixed(0)}/s)`);
  for (const [kind, list] of Object.entries(times)) {
    list.sort((a, b) => a - b);
    const at = (p: number) => Math.round(list[Math.floor((list.length - 1) * p)]!);
    console.log(`  ${kind.padEnd(20)} n=${String(list.length).padStart(5)}  p50=${at(0.5)}ms  p95=${at(0.95)}ms  max=${at(1)}ms`);
  }
  // What the doors reported must be what each company's own table holds, and nowhere else.
  for (const c of companies) {
    const [row] = await controlDb.$queryRawUnsafe<{ n: bigint; foreign: bigint }[]>(`SELECT count(*) AS n, count(*) FILTER (WHERE "memberId" NOT LIKE 'c${c.n}-%') AS "foreign" FROM "${c.schema}"."Attendance"`);
    if (Number(row!.n) !== PUNCHES || Number(row!.foreign) !== 0) problems.push(`company ${c.n}: ${row!.n} attendance rows (${row!.foreign} foreign), expected ${PUNCHES}`);
  }
  console.log(`Cross-company leaks: ${leaks}`);
  console.log(`Problems: ${problems.length}`);
  for (const line of problems.slice(0, 15)) console.log(`  ${line}`);
  await controlDb.$disconnect();
  process.exitCode = problems.length ? 1 : 0;
}

async function main() {
  loadEnvConfig(process.cwd(), false);
  if (process.env.TENANT_SCHEMAS !== "1") throw new Error("Set TENANT_SCHEMAS=1.");
  const command = process.argv[2];
  if (command === "seed") await seed();
  else if (command === "run") await run();
  else throw new Error("Use: load-companies.ts seed|run");
}
main().catch((err) => { console.error(err); process.exitCode = 1; });

/**
 * VPS job runner (no Vercel, no HTTP):
 *
 *   npm run job:daily-maintenance [-- --dry-run] [-- --force] [-- --run-key=2026-11-30]
 *   npm run job:biometric-sync   [-- --dry-run]
 *
 * Loads env the same way Next.js does (.env, .env.production, …, plus the
 * process environment, which wins), then runs the job under a JobRun claim
 * so overlapping or repeated cron triggers cannot double-run.
 * Exit codes: 0 = succeeded or safely skipped, 1 = failed, 2 = usage error.
 */
import { loadEnvConfig } from "@next/env";

async function main(): Promise<number> {
  const [name, ...flags] = process.argv.slice(2);
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

  // Import after env is loaded (Prisma, secrets).
  const { isJobName, JOBS, runNamedJob } = await import("../../src/backend/jobs/definitions");
  const { prisma } = await import("../../src/backend/prisma");

  if (!name || !isJobName(name)) {
    console.error(`Usage: run-job <${Object.keys(JOBS).join("|")}> [--dry-run] [--force] [--run-key=KEY]`);
    return 2;
  }
  const dryRun = flags.includes("--dry-run");
  const force = flags.includes("--force");
  const runKey = flags.find((f) => f.startsWith("--run-key="))?.slice("--run-key=".length);

  try {
    const outcome = await runNamedJob(name, { dryRun, force, runKey });
    console.log(JSON.stringify(outcome, null, 2));
    return 0;
  } catch (err) {
    const summary = (err as { summary?: unknown }).summary;
    console.error(JSON.stringify({ status: "FAILED", job: name, error: err instanceof Error ? err.message : String(err), summary }, null, 2));
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);

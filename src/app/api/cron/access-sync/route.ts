import { NextResponse, type NextRequest } from "next/server";
import { cronAuthError } from "@/backend/cron-auth";
import { log } from "@/backend/logger";
import { runNamedJob } from "@/backend/jobs/definitions";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Manual / legacy trigger for the biometric access sync job. On the VPS it
 * normally runs from cron via `npm run job:biometric-sync`; both share the
 * same JobRun claim (one run per IST hour).
 *
 *   GET|POST /api/cron/access-sync   Authorization: Bearer <CRON_SECRET>   [?dryRun=1]
 */
async function handle(req: NextRequest) {
  const authError = cronAuthError(req);
  if (authError) return authError;
  const dryRun = ["1", "true"].includes(req.nextUrl.searchParams.get("dryRun") ?? "");
  try {
    const outcome = await runNamedJob("biometric-sync", { dryRun });
    return NextResponse.json({ ok: true, ...outcome }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    log.error("api.cron.access-sync", "biometric-sync failed", err);
    return NextResponse.json({ ok: false, error: "Job failed; see server logs." }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;

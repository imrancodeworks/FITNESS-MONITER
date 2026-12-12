import { NextResponse, type NextRequest } from "next/server";
import { cronAuthError } from "@/backend/cron-auth";
import { clientIp } from "@/backend/client-ip";
import { getDeepHealth } from "@/backend/ops-health";
import { hitRateLimit } from "@/backend/rate-limit";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

/**
 * Operator health: jobs, notifications, interface errors, schema integrity and worker
 * facts. Authorization: Bearer <CRON_SECRET>. 200 = ok or degraded (see alerts), 503 = down.
 *
 * Staging only (STAGING_PROBES=true): ?probe=ratelimit&key=<nonce> also records one hit
 * on a shared 5-per-minute window, so scripts/ops/staging-parity.ts can prove all
 * cluster workers share one RateLimit table.
 */
export async function GET(req: NextRequest) {
  const denied = cronAuthError(req);
  if (denied) return denied;
  const health = await getDeepHealth();
  const body: Record<string, unknown> = { ...health, request: { clientIpSeen: clientIp(req.headers) } };
  const probeKey = req.nextUrl.searchParams.get("key") ?? "";
  if (process.env.STAGING_PROBES === "true" && req.nextUrl.searchParams.get("probe") === "ratelimit" && /^[a-z0-9-]{8,64}$/.test(probeKey)) {
    const result = await hitRateLimit(`staging-probe:${probeKey}`, 5, 60_000);
    body.probe = { limited: result.limited };
  }
  return NextResponse.json(body, { status: health.status === "down" ? 503 : 200, headers: NO_STORE });
}

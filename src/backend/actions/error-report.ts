"use server";
import { headers } from "next/headers";
import { log } from "@/backend/logger";
import { prisma } from "@/backend/prisma";
import { clientIp } from "@/backend/client-ip";
import { hitRateLimit } from "@/backend/rate-limit";
import { istDateKey } from "@/shared/ist-date";
import { UI_ERROR_KEY_PREFIX } from "@/backend/ops-health";

/**
 * Error boundaries send only a Next digest; server logs never receive user data or browser stack traces.
 * Each report also bumps a per-scope, per-IST-day counter that /api/health/deep exposes. The counter is
 * throttled per client so a scripted caller cannot flood it.
 */
export async function reportUiError(scope: string, digest: string) {
  const safeScope = scope === "dashboard" ? "dashboard" : "app";
  log.error(`error-boundary.${safeScope}`, "Unhandled interface error", new Error("Client error details omitted"), { digest: String(digest).slice(0, 120) });
  try {
    const ip = clientIp(await headers()) ?? "unknown";
    if ((await hitRateLimit(`telemetry:ui-error-ip:${ip}`, 30, 10 * 60_000)).limited) return;
    const key = `${UI_ERROR_KEY_PREFIX}${safeScope}:${istDateKey()}`;
    await prisma.$executeRaw`
      INSERT INTO "RateLimit" ("key", "count", "windowStart") VALUES (${key}, 1, now())
      ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimit"."count" + 1`;
  } catch (error) {
    log.warn("telemetry.ui-error", "Could not record interface error counter", { error: error instanceof Error ? error.message : String(error) });
  }
}

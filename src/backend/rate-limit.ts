import { log } from "@/backend/logger";
import { controlDb as prisma } from "@/backend/prisma";

/**
 * Fixed-window rate limiter stored in PostgreSQL, so limits hold across
 * restarts and multiple app processes (unlike an in-memory Map).
 * One atomic upsert per call — no read-then-write race.
 */

export interface RateLimitResult {
  limited: boolean;
  count: number;
}

/** Records one hit for `key` and reports whether the limit is now exceeded. */
export async function hitRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "count", "windowStart")
    VALUES (${key}, 1, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < ${cutoff} THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < ${cutoff} THEN ${now} ELSE "RateLimit"."windowStart" END
    RETURNING "count"`;
  const count = Number(rows[0]?.count ?? 1);
  // Opportunistic cleanup of long-expired windows (~1% of calls).
  if (Math.random() < 0.01) {
    prisma.rateLimit
      .deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } })
      .catch((err) => log.error("lib.rate-limit", "cleanup failed", err));
  }
  return { limited: count > limit, count };
}

/** True when `key` has already used up `limit` hits in the current window (does not count a hit). */
export async function isRateLimited(key: string, limit: number, windowMs: number): Promise<boolean> {
  const row = await prisma.rateLimit.findUnique({ where: { key } });
  if (!row) return false;
  if (row.windowStart.getTime() < Date.now() - windowMs) return false;
  return row.count >= limit;
}

export async function resetRateLimit(key: string): Promise<void> {
  await prisma.rateLimit.deleteMany({ where: { key } });
}

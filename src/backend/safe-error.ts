import { log } from "@/backend/logger";

/** Database and programming errors: their text describes internals, so users never see it. */
function isInternal(err: Error): boolean {
  return err.name.startsWith("Prisma") || "code" in err || [TypeError, ReferenceError, RangeError, SyntaxError].some((type) => err instanceof type);
}

/** The message to show a user: our own refusals as written, anything else replaced by `fallback` and logged. */
export function publicErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message && !isInternal(err)) return err.message;
  log.error("safe-error", fallback, err);
  return fallback;
}

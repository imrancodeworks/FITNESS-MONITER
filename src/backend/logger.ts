/**
 * Minimal structured (one JSON object per line) server logger.
 *
 *  - Every line carries a timestamp, level, scope (route / action / job) and
 *    a message, so `journalctl -u gym-crm -o cat | jq` works on the VPS.
 *  - Values under sensitive keys (OTP codes, tokens, passwords, cookies,
 *    secrets) are redacted before printing.
 *  - Errors are logged with name/message, Prisma error code and (outside
 *    production) the stack. Nothing here is ever sent to the browser:
 *    callers return a generic message to the client.
 */

type Level = "info" | "warn" | "error";

const SENSITIVE_KEY = /pass(word)?|secret|token|otp|cookie|authorization|^session$|sessionToken|api[-_]?key|hash|utr/i;

function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth > 4) return "[…]";
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY.test(k) ? "[REDACTED]" : redact(v, depth + 1);
  }
  return out;
}

export function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    const e = err as Error & { code?: unknown; digest?: unknown };
    return {
      name: e.name,
      message: e.message.slice(0, 500),
      ...(typeof e.code === "string" ? { code: e.code } : {}),
      ...(typeof e.digest === "string" ? { digest: e.digest } : {}),
      ...(process.env.NODE_ENV !== "production" && e.stack ? { stack: e.stack.split("\n").slice(0, 6).join("\n") } : {}),
    };
  }
  return { message: String(err).slice(0, 500) };
}

function write(level: Level, scope: string, message: string, fields?: Record<string, unknown>) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    scope,
    msg: message,
    ...(fields ? (redact(fields) as Record<string, unknown>) : {}),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const log = {
  info: (scope: string, message: string, fields?: Record<string, unknown>) => write("info", scope, message, fields),
  warn: (scope: string, message: string, fields?: Record<string, unknown>) => write("warn", scope, message, fields),
  /** Logs a caught error (never throws). */
  error: (scope: string, message: string, err?: unknown, fields?: Record<string, unknown>) =>
    write("error", scope, message, { ...fields, ...(err !== undefined ? { error: serializeError(err) } : {}) }),
};

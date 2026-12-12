import { validateServerEnv } from "@/backend/env";

// Imported by instrumentation.ts on the Node.js runtime only.
try {
  validateServerEnv();
} catch (err) {
  console.error(`[startup] FATAL: ${err instanceof Error ? err.message : String(err)}`);
  // Refuse to serve traffic with a forgeable / missing secret.
  if (process.env.NODE_ENV === "production") process.exit(1);
  throw err;
}

/**
 * Runs once when a Next.js server instance starts, before it serves requests.
 * A missing or weak secret aborts start-up instead of running insecurely.
 * The Node-only check lives in its own module so it is never bundled for Edge.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}

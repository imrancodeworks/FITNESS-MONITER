"use server";
import { log } from "@/lib/logger";

/** Error boundaries send only a Next digest; server logs never receive user data or browser stack traces. */
export async function reportUiError(scope: string, digest: string) {
  const safeScope = scope === "dashboard" ? "dashboard" : "app";
  log.error(`error-boundary.${safeScope}`, "Unhandled interface error", new Error("Client error details omitted"), { digest: digest.slice(0, 120) });
}

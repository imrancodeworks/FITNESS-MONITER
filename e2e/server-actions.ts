import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { APIRequestContext } from "@playwright/test";

/**
 * Calls a compiled server action exactly the way the browser does: POST to a page
 * that hosts it, `Next-Action: <id>`, arguments encoded with React's own encodeReply.
 * This lets a test send *any* arguments (forged ids, extra fields) to every action
 * without going through the UI that would normally constrain them.
 */
const load = createRequire(`${process.cwd()}/package.json`);
const { encodeReply } = load("next/dist/compiled/react-server-dom-webpack/client.node") as { encodeReply: (value: unknown) => Promise<string | FormData> };

export interface ActionEntry { id: string; name: string; file: string; page: string }

/** Every action the production build can be asked to run (`.next/server/server-reference-manifest.json`). */
export function loadActions(): ActionEntry[] {
  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as { node: Record<string, { workers: Record<string, unknown>; filename: string; exportedName: string }> };
  return Object.entries(manifest.node).map(([id, entry]) => {
    const workers = Object.keys(entry.workers);
    const worker = workers.find((w) => !w.includes("[")) ?? workers[0];
    return { id, name: entry.exportedName, file: entry.filename.replace(/\\/g, "/").split("/src/").pop()!, page: pagePath(worker) };
  });
}

/** "app/(dashboard)/members/[id]/page" → "/members/x" */
export function pagePath(worker: string): string {
  const path = worker.replace(/^app/, "").replace(/\/page$/, "").replace(/\/\([^)]+\)/g, "").replace(/\[\[?\.{0,3}[^\]]+\]\]?/g, "x");
  return path || "/";
}

export async function callAction(request: APIRequestContext, action: ActionEntry, args: unknown[], baseURL: string): Promise<{ status: number; body: string }> {
  const encoded = await encodeReply(args);
  // Native fetch, not request.post({ multipart }): Playwright's multipart encoder does not keep React's
  // reply fields intact, so the action would see an empty FormData. Cookies come from the signed-in context.
  const cookie = (await request.storageState()).cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const headers: Record<string, string> = { "next-action": action.id, accept: "text/x-component", origin: baseURL, cookie };
  if (typeof encoded === "string") headers["content-type"] = "text/plain;charset=UTF-8";
  const response = await fetch(new URL(action.page, baseURL), { method: "POST", headers, body: encoded, redirect: "manual" });
  return { status: response.status, body: await response.text() };
}

/** FormData-shaped argument (actions declared `(prevState, formData)` or `(formData)`). */
export function form(fields: Record<string, string | number | boolean | null | undefined>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined && value !== null) fd.set(key, String(value));
  return fd;
}

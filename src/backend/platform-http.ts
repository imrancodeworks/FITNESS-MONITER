import { NextResponse } from "next/server";
import { platformPerimeterAllows } from "@/backend/platform-perimeter";

export function platformNotFound(request: Request): NextResponse | null {
  return platformPerimeterAllows(request.headers) ? null : new NextResponse("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
}

export function platformSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try { return new URL(origin).host.toLowerCase() === host.toLowerCase(); } catch { return false; }
}

export async function readPlatformJson(request: Request, maxBytes = 8_192): Promise<unknown | null> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes) return null;
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export function platformApiError(error: unknown, fallback = "Request could not be completed."): NextResponse {
  const message = error instanceof Error ? error.message : "";
  const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" ? error.status : undefined;
  if (status) return NextResponse.json({ ok: false, error: message || fallback }, { status, headers: { "Cache-Control": "no-store" } });
  if (/not found|already in use|valid|future|expiry|must be|unknown feature|reason/i.test(message)) {
    return NextResponse.json({ ok: false, error: message }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ ok: false, error: fallback }, { status: 500, headers: { "Cache-Control": "no-store" } });
}

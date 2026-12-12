import { log } from "@/backend/logger";
import { NextResponse, type NextRequest } from "next/server";
import { requestIp, resolveDevice, type DeviceLookup } from "@/backend/devices";

/** ADMS firmware expects plain text bodies. */
export function admsText(body: string, status = 200): NextResponse {
  return new NextResponse(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * Authenticates the calling device: ?SN= plus its per-device push token,
 * taken from the /adms/<token>/iclock/* path, or ?pt= on the legacy path.
 * Every refusal is a 403 with no detail, so the endpoint reveals nothing about
 * which serials are registered.
 */
export async function deviceFromRequest(
  req: NextRequest,
  pushToken: string | null = null,
): Promise<{ lookup: Extract<DeviceLookup, { ok: true }> } | { response: NextResponse }> {
  const params = req.nextUrl.searchParams;
  const sn = params.get("SN") ?? params.get("sn");
  const ip = requestIp(req.headers);
  const lookup = await resolveDevice(sn, ip, { auth: "push-token", pushToken: pushToken ?? params.get("pt") });
  if (lookup.ok) return { lookup };
  log.warn("lib.iclock-http", `refused SN=${sn?.slice(0, 40) ?? "-"} (${lookup.reason}) from ${ip ?? "unknown"}`);
  return { response: admsText("ERROR: forbidden", 403) };
}

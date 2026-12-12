import type { NextRequest } from "next/server";
import { admsCdataGet, admsCdataPost, admsDeviceCmd, admsGetRequest, admsPing } from "@/backend/adms-handlers";
import { admsText } from "@/backend/iclock-http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Authenticated ADMS entry point for eSSL / ZKTeco devices:
 *   https://<host>/adms/<push-token>/iclock/{cdata|getrequest|devicecmd}[.aspx]?SN=…
 * The push token is per device (see Attendance → Devices) and is verified
 * together with the serial number on every request.
 */

type Ctx = { params: Promise<{ token: string; endpoint?: string[] }> };

async function route(ctx: Ctx): Promise<{ token: string; endpoint: string }> {
  const { token, endpoint } = await ctx.params;
  const name = (endpoint ?? []).join("/").toLowerCase().replace(/\.aspx$/, "");
  return { token, endpoint: name };
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const { token, endpoint } = await route(ctx);
  if (endpoint === "") return admsPing(req, token);
  if (endpoint === "cdata") return admsCdataGet(req, token);
  if (endpoint === "getrequest") return admsGetRequest(req, token);
  return admsText("ERROR: forbidden", 403);
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const { token, endpoint } = await route(ctx);
  if (endpoint === "cdata") return admsCdataPost(req, token);
  if (endpoint === "devicecmd") return admsDeviceCmd(req, token);
  return admsText("ERROR: forbidden", 403);
}

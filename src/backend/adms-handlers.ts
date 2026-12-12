import { log } from "@/backend/logger";
import { BodyTooLargeError, readBoundedText } from "@/backend/route-schemas";
import { after, type NextRequest, type NextResponse } from "next/server";
import { countRecords, formatCommands, handshakeResponse, parseAttLog, parseDeviceCmdReplies, punchDirectionFromStatus } from "@/backend/adms";
import { acknowledgeCommands, syncMemberAccessSafely, takeCommandsForDevice } from "@/backend/devices";
import { admsText, deviceFromRequest } from "@/backend/iclock-http";
import { processDevicePunches } from "@/backend/punch";
import { isFeatureEnabled } from "@/backend/feature-flags";

/**
 * ADMS (eSSL / ZKTeco push protocol) handlers. Every call is authenticated by
 * deviceFromRequest(): registered serial + per-device push token (+ IP lock).
 * `pushToken` comes from the /adms/<token>/iclock/* path; null means "read ?pt=".
 */

const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** Base path ping used by some firmware to test reachability. */
export async function admsPing(req: NextRequest, pushToken: string | null): Promise<NextResponse> {
  const resolved = await deviceFromRequest(req, pushToken);
  if ("response" in resolved) return resolved.response;
  if (!(await isFeatureEnabled(resolved.lookup.device.gymId, "biometric_sync"))) {
    return admsText("ERROR: forbidden (biometric_sync disabled)", 403);
  }
  return admsText("OK");
}

/** Handshake: GET /iclock/cdata?SN=XXXX&options=all&pushver=2.4.1 (also a plain ping). */
export async function admsCdataGet(req: NextRequest, pushToken: string | null): Promise<NextResponse> {
  const resolved = await deviceFromRequest(req, pushToken);
  if ("response" in resolved) return resolved.response;
  const { device } = resolved.lookup;
  if (!(await isFeatureEnabled(device.gymId, "biometric_sync"))) return admsText("ERROR: forbidden", 403);
  if (req.nextUrl.searchParams.get("options") === "all" || req.nextUrl.searchParams.has("pushver")) {
    return admsText(handshakeResponse(device.serialNumber));
  }
  return admsText("OK");
}

/** Data push: POST /iclock/cdata?SN=XXXX&table=ATTLOG — replies "OK: <n>" so the firmware advances. */
export async function admsCdataPost(req: NextRequest, pushToken: string | null): Promise<NextResponse> {
  const resolved = await deviceFromRequest(req, pushToken);
  if ("response" in resolved) return resolved.response;
  const { device } = resolved.lookup;
  if (!(await isFeatureEnabled(device.gymId, "biometric_sync"))) return admsText("ERROR: forbidden", 403);

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return admsText("ERROR: payload too large", 413);

  const table = (req.nextUrl.searchParams.get("table") ?? "").toUpperCase();
  let body: string;
  try {
    body = await readBoundedText(req, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof BodyTooLargeError) return admsText("ERROR: payload too large", 413);
    return admsText("ERROR: unreadable body", 400);
  }
  if (body.length > MAX_BODY_BYTES) return admsText("ERROR: payload too large", 413);

  if (table !== "ATTLOG") {
    // OPERLOG, BIODATA, ATTPHOTO, options… are acknowledged so the device does
    // not retry them forever; access data lives in this app.
    return admsText(`OK: ${table === "ATTPHOTO" ? 1 : countRecords(body)}`);
  }

  const { punches, malformed } = parseAttLog(body);
  if (malformed) log.warn("lib.adms-handlers", `${device.serialNumber}: skipped ${malformed} malformed ATTLOG line(s)`);

  try {
    const { results, deniedMemberIds } = await processDevicePunches(
      device,
      punches.map((p) => ({
        pin: p.pin,
        at: p.at,
        rawTimestamp: p.rawTimestamp,
        // Status 0 on single-reader turnstiles: treat as IN, or OUT when already inside.
        direction: punchDirectionFromStatus(p.status) === "OUT" ? "OUT" : "AUTO",
      })),
      "ADMS",
    );
    if (results.some((r) => r.outcome === "ERROR")) {
      // Ask the device to resend; idempotency keys make the retry safe.
      return admsText("ERROR: retry", 500);
    }
    if (deniedMemberIds.length) {
      // Lock the members on every gate so the next attempt is refused at the device.
      after(async () => {
        for (const id of deniedMemberIds) await syncMemberAccessSafely(id);
      });
    }
    return admsText(`OK: ${punches.length + malformed}`);
  } catch (err) {
    log.error("lib.adms-handlers", `ATTLOG processing failed for ${device.serialNumber}`, err);
    return admsText("ERROR: retry", 500);
  }
}

/** Heartbeat + command poll: GET /iclock/getrequest?SN=XXXX → "C:<id>:<command>" lines or "OK". */
export async function admsGetRequest(req: NextRequest, pushToken: string | null): Promise<NextResponse> {
  const resolved = await deviceFromRequest(req, pushToken);
  if ("response" in resolved) return resolved.response;
  if (!(await isFeatureEnabled(resolved.lookup.device.gymId, "biometric_sync"))) return admsText("ERROR: forbidden", 403);
  try {
    const commands = await takeCommandsForDevice(resolved.lookup.device.id);
    return admsText(commands.length ? formatCommands(commands) : "OK");
  } catch (err) {
    log.error("lib.adms-handlers", "getrequest failed", err);
    return admsText("OK");
  }
}

/** Command results: POST /iclock/devicecmd?SN=XXXX with "ID=12&Return=0&CMD=DATA" lines. */
export async function admsDeviceCmd(req: NextRequest, pushToken: string | null): Promise<NextResponse> {
  const resolved = await deviceFromRequest(req, pushToken);
  if ("response" in resolved) return resolved.response;
  if (!(await isFeatureEnabled(resolved.lookup.device.gymId, "biometric_sync"))) return admsText("ERROR: forbidden", 403);
  try {
    const replies = parseDeviceCmdReplies(await req.text());
    await acknowledgeCommands(resolved.lookup.device.id, replies);
  } catch (err) {
    log.error("lib.adms-handlers", "devicecmd failed", err);
  }
  return admsText("OK");
}

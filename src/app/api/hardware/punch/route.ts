import { log } from "@/backend/logger";
import { after, NextResponse, type NextRequest } from "next/server";
import { HardwarePunchBody, readJsonRequest } from "@/backend/route-schemas";
import { requestIp, resolveDevice, syncMemberAccessSafely } from "@/backend/devices";
import { processDevicePunches, type DevicePunch } from "@/backend/punch";
import { parseIstTimestamp } from "@/shared/time";
import { isFeatureEnabled } from "@/backend/feature-flags";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * JSON punch API for LAN bridge agents (Python/C# services that poll ZKTeco
 * devices over the local network and forward punches).
 *
 *   POST /api/hardware/punch
 *   X-Device-Serial: <device serial number registered in Devices>
 *   Authorization:   Bearer <device API key>
 *   { "punches": [ { "pin": "17", "timestamp": "2026-11-06 06:42:10", "direction": "IN" } ] }
 *
 * `timestamp` is device-local IST ("YYYY-MM-DD HH:mm:ss") or ISO-8601 with an
 * offset. Each result carries `allowed`, so a bridge that controls the
 * turnstile relay can open the gate only for permitted members.
 */

const bodySchema = HardwarePunchBody;

function parseTimestamp(value: string): Date | null {
  const ist = parseIstTimestamp(value);
  if (ist) return ist;
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) return null; // require an explicit offset for ISO
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const apiKey = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  const lookup = await resolveDevice(req.headers.get("x-device-serial"), requestIp(req.headers), {
    auth: "api-key",
    apiKey,
  });
  if (!lookup.ok) {
    log.warn("api.hardware.punch", `refused (${lookup.reason}) from ${requestIp(req.headers) ?? "unknown"}`);
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  if (!(await isFeatureEnabled(lookup.device.gymId, "biometric_sync"))) return NextResponse.json({ ok: false, error: "FEATURE_DISABLED" }, { status: 403, headers: { "Cache-Control": "no-store" } });

  // 500 punches of ~150 bytes each fit well inside 128 KB.
  const body = await readJsonRequest(req, 131_072);
  if (!body.ok) return NextResponse.json({ ok: false, error: body.status === 413 ? body.error : "Body must be JSON" }, { status: body.status });
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Invalid body" }, { status: 400 });
  }

  const punches: DevicePunch[] = [];
  const invalid: { index: number; error: string }[] = [];
  parsed.data.punches.forEach((p, index) => {
    const at = parseTimestamp(p.timestamp);
    if (!at) {
      invalid.push({ index, error: "Unparseable timestamp" });
      return;
    }
    const direction = p.direction ?? (p.status === 1 || p.status === 5 ? "OUT" : "AUTO");
    punches.push({ pin: p.pin, card: p.card, at, rawTimestamp: p.timestamp, direction });
  });

  try {
    const { results, deniedMemberIds } = await processDevicePunches(lookup.device, punches, "BRIDGE");
    if (deniedMemberIds.length) {
      after(async () => {
        for (const id of deniedMemberIds) await syncMemberAccessSafely(id);
      });
    }
    const summary: Record<string, number> = {};
    for (const r of results) summary[r.outcome] = (summary[r.outcome] ?? 0) + 1;
    return NextResponse.json(
      // A punch that failed must not be taken as delivered: 503 makes the bridge resend (safe, punches are idempotent).
      { ok: !summary.ERROR, device: lookup.device.serialNumber, summary, results, invalid },
      { status: summary.ERROR ? 503 : 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    log.error("api.hardware.punch", "failed", err);
    return NextResponse.json({ ok: false, error: "Processing failed; safe to retry" }, { status: 500 });
  }
}

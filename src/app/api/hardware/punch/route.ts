import { log } from "@/lib/logger";
import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requestIp, resolveDevice, syncMemberAccessSafely } from "@/lib/devices";
import { processDevicePunches, type DevicePunch } from "@/lib/punch";
import { parseIstTimestamp } from "@/lib/time";
import { isFeatureEnabled } from "@/lib/feature-flags";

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

const punchSchema = z
  .object({
    pin: z.string().trim().regex(/^[A-Za-z0-9_-]{1,24}$/).optional(),
    card: z.string().trim().regex(/^[A-Za-z0-9]{1,24}$/).optional(),
    timestamp: z.string().trim().min(10).max(40),
    direction: z.enum(["IN", "OUT", "AUTO"]).optional(),
    status: z.number().int().min(0).max(255).optional(),
  })
  .refine((p) => p.pin || p.card, "Each punch needs a pin or card");

const bodySchema = z.object({ punches: z.array(punchSchema).min(1).max(500) });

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

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Invalid body" }, { status: 422 });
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
      { ok: true, device: lookup.device.serialNumber, summary, results, invalid },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    log.error("api.hardware.punch", "failed", err);
    return NextResponse.json({ ok: false, error: "Processing failed; safe to retry" }, { status: 500 });
  }
}

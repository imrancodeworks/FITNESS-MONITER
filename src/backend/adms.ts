// eSSL / ZKTeco "ADMS" (PUSH / iClock) wire protocol — pure helpers.
//
// Device → server
//   GET  /iclock/cdata?SN=..&options=all&pushver=..   handshake / config exchange
//   POST /iclock/cdata?SN=..&table=ATTLOG&Stamp=..    attendance punches (text body)
//   POST /iclock/cdata?SN=..&table=OPERLOG            user/fingerprint/admin ops
//   GET  /iclock/getrequest?SN=..                     heartbeat + command poll
//   POST /iclock/devicecmd?SN=..                      command results
//
// ATTLOG body: one record per line, tab separated:
//   PIN \t YYYY-MM-DD HH:mm:ss \t Status \t VerifyType \t WorkCode \t Reserved…
// Status: 0 check-in, 1 check-out, 2 break-out, 3 break-in, 4 OT-in, 5 OT-out.
// VerifyType: 0 password, 1 fingerprint, 2 card, 15 face, … (firmware dependent).

import { istDateKey, parseIstTimestamp } from "@/shared/time";

export interface AdmsPunch {
  pin: string;
  /** Raw device-local timestamp, used for idempotency keys. */
  rawTimestamp: string;
  at: Date;
  /** IST calendar date of the punch, "YYYY-MM-DD". */
  date: string;
  status: number;
  verifyType: number | null;
  workCode: string | null;
}

export interface AttLogParseResult {
  punches: AdmsPunch[];
  malformed: number;
}

const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;

function toInt(v: string | undefined): number | null {
  if (v === undefined || v.trim() === "") return null;
  const n = Number.parseInt(v.trim(), 10);
  return Number.isFinite(n) ? n : null;
}

/** Parses an ATTLOG push body. Tolerates CRLF, blank lines and space-separated firmware. */
export function parseAttLog(body: string): AttLogParseResult {
  const punches: AdmsPunch[] = [];
  let malformed = 0;

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/\0/g, "").trim();
    if (!line) continue;

    let fields = line.split("\t").map((f) => f.trim());
    if (fields.length < 2 || !TIMESTAMP_RE.test(fields[1] ?? "")) {
      // Some firmware separates with spaces: "PIN YYYY-MM-DD HH:mm:ss STATUS VERIFY …"
      const parts = line.split(/\s+/);
      if (parts.length >= 3) fields = [parts[0]!, `${parts[1]} ${parts[2]}`, ...parts.slice(3)];
    }

    const [pin, ts, status, verify, workCode] = fields;
    if (!pin || !/^[A-Za-z0-9_-]{1,24}$/.test(pin) || !ts || !TIMESTAMP_RE.test(ts)) {
      malformed++;
      continue;
    }
    const at = parseIstTimestamp(ts);
    if (!at) {
      malformed++;
      continue;
    }
    punches.push({
      pin,
      rawTimestamp: ts,
      at,
      date: istDateKey(at),
      status: toInt(status) ?? 0,
      verifyType: toInt(verify),
      workCode: workCode && workCode !== "0" ? workCode : null,
    });
  }
  return { punches, malformed };
}

/** OUT for check-out / OT-out status codes, IN otherwise. */
export function punchDirectionFromStatus(status: number): "IN" | "OUT" {
  return status === 1 || status === 5 ? "OUT" : "IN";
}

/** Counts non-empty records in any table push (OPERLOG, BIODATA, …). */
export function countRecords(body: string): number {
  return body.split(/\r?\n/).filter((l) => l.replace(/\0/g, "").trim().length > 0).length;
}

export interface HandshakeOptions {
  /** Seconds between heartbeats / command polls. */
  delay?: number;
  errorDelay?: number;
  transTimes?: string;
}

/**
 * Response to the initial GET /iclock/cdata?options=all handshake.
 * TimeZone is in minutes for push protocol ≥ 2.x (330 = IST).
 * Realtime=1 makes the device push each punch immediately.
 */
export function handshakeResponse(serialNumber: string, opts: HandshakeOptions = {}): string {
  const stamp = "9999";
  return [
    `GET OPTION FROM: ${serialNumber}`,
    `Stamp=${stamp}`,
    `OpStamp=${stamp}`,
    `ErrorDelay=${opts.errorDelay ?? 60}`,
    `Delay=${opts.delay ?? 30}`,
    `ResStamp=${stamp}`,
    `TransTimes=${opts.transTimes ?? "00:00;14:05"}`,
    "TransInterval=1",
    "TransFlag=1111000000",
    "TimeZone=330",
    "Realtime=1",
    "Encrypt=0",
  ].join("\n");
}

export interface DeviceCommandReply {
  id: number;
  returnCode: number;
  cmd: string | null;
}

/** Parses POST /iclock/devicecmd bodies: "ID=12&Return=0&CMD=DATA" (one per line). */
export function parseDeviceCmdReplies(body: string): DeviceCommandReply[] {
  const replies: DeviceCommandReply[] = [];
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.replace(/\0/g, "").trim();
    if (!trimmed) continue;
    const params = new URLSearchParams(trimmed);
    const id = toInt(params.get("ID") ?? undefined);
    const ret = toInt(params.get("Return") ?? undefined);
    if (id === null || ret === null) continue;
    replies.push({ id, returnCode: ret, cmd: params.get("CMD") });
  }
  return replies;
}

/** Formats queued commands for a getrequest reply. */
export function formatCommands(commands: { id: number; command: string }[]): string {
  return commands.map((c) => `C:${c.id}:${c.command}`).join("\n");
}

/** Device displays are ASCII-only and fields are tab-delimited: sanitise text. */
export function deviceSafeText(value: string, maxLength = 24): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/[\t=]/g, " ")
    .trim()
    .slice(0, maxLength);
}

/**
 * ADMS "DATA UPDATE USERINFO" command. Access is controlled by the user's
 * access group: the device's group for locked members must be configured with
 * a no-access time zone (see the Devices tab). Fingerprint templates are kept.
 */
export function userInfoCommand(user: { pin: string; name: string; card: string | null; group: number }): string {
  return [
    `DATA UPDATE USERINFO PIN=${deviceSafeText(user.pin, 24)}`,
    `Name=${deviceSafeText(user.name)}`,
    "Pri=0",
    "Passwd=",
    `Card=${user.card ? deviceSafeText(user.card, 20) : ""}`,
    `Grp=${user.group}`,
    "TZ=0000000000000000",
    "Verify=-1",
  ].join("\t");
}

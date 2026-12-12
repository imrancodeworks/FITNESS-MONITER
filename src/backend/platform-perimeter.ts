import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { clientIp } from "@/backend/client-ip";

function equalSecret(actual: string | null, expected: string): boolean {
  const left = Buffer.from(actual ?? "", "utf8");
  const right = Buffer.from(expected, "utf8");
  if (left.length !== right.length) {
    timingSafeEqual(Buffer.alloc(right.length), right);
    return false;
  }
  return timingSafeEqual(left, right);
}

function allowedIpEntries(): string[] | null {
  const configured = process.env.SUPER_ADMIN_ALLOWED_IPS?.trim();
  if (!configured) return null;
  return configured.split(",").map((entry) => entry.trim().replace(/^::ffff:/i, "")).filter((entry) => isIP(entry) !== 0);
}

function accessHeaderConfig(): { name: string; secret: string } | null | false {
  const configured = process.env.SUPER_ADMIN_ACCESS_HEADER?.trim();
  if (!configured) return null;
  const splitAt = configured.indexOf(":");
  if (splitAt <= 0) return false;
  const name = configured.slice(0, splitAt).trim();
  const secret = configured.slice(splitAt + 1);
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || !secret.trim()) return false;
  return { name: name.toLowerCase(), secret };
}

/** Optional network/header rings. IP resolution trusts only the configured right-most proxy hops. */
export function platformPerimeterAllows(headers: Headers): boolean {
  const allowedIps = allowedIpEntries();
  if (allowedIps !== null) {
    const ip = clientIp(headers);
    if (!ip || allowedIps.length === 0 || !allowedIps.includes(ip.replace(/^::ffff:/i, ""))) return false;
  }
  const header = accessHeaderConfig();
  if (header === false) return false;
  if (header && !equalSecret(headers.get(header.name), header.secret)) return false;
  return true;
}


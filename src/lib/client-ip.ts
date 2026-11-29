/**
 * Client IP resolution that cannot be spoofed with a forged X-Forwarded-For.
 *
 * Deployment contract (see deploy notes): the Node server listens on
 * 127.0.0.1 only and is reached through exactly TRUSTED_PROXY_HOPS reverse
 * proxies (default 1 = Nginx/Caddy), each of which APPENDS the peer address
 * ($proxy_add_x_forwarded_for). The client can prepend anything it likes, but
 * the right-most N entries are written by our own proxies, so the entry at
 * position (length - N) is the real client address.
 *
 * X-Real-IP and the left-most X-Forwarded-For value are never trusted.
 */

const IP_RE = /^[0-9a-fA-F:.]{2,45}$/;

function trustedHops(): number {
  const n = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "1", 10);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 1;
}

export function clientIp(headers: Headers): string | null {
  const hops = trustedHops();
  if (hops === 0) return null; // no proxy: the socket address is not visible here
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const candidate = chain.length >= hops ? chain[chain.length - hops] : undefined;
  if (!candidate) return null;
  // Strip IPv4-mapped IPv6 prefix so allow-lists can use plain IPv4.
  const ip = candidate.replace(/^::ffff:/i, "");
  return IP_RE.test(ip) ? ip : null;
}

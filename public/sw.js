/* Member Pass service worker.
 * Scope is "/" (so the installed app can open /p and /r links), but it only
 * intervenes for the member app (/m), its icons and Next's immutable static
 * assets. Staff dashboard pages and every API are never cached.
 */
const VERSION = "member-v1";
const SHELL = ["/m/login", "/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("member-") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0f1d;color:#e2e8f0;font-family:system-ui,sans-serif;text-align:center;padding:24px}p{color:#94a3b8}</style></head>
<body><div><h1>You're offline</h1><p>Reconnect to load your Member Pass.</p></div></body></html>`;

function isMemberPage(url) {
  return url.pathname === "/m" || (url.pathname.startsWith("/m/") && !url.pathname.startsWith("/m/pass") && !url.pathname.startsWith("/m/auth"));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Immutable build assets & icons: cache-first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Member pages: network-first so data is live, last good copy when offline.
  if (req.mode === "navigate" && isMemberPage(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req)
            .then((hit) => hit || caches.match("/m"))
            .then((hit) => hit || new Response(OFFLINE_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } })),
        ),
    );
  }
  // Everything else (staff app, APIs, /m/pass): untouched.
});

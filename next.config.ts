import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), browsing-topics=()" },
  {
    key: "Content-Security-Policy",
    value: `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';`,
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  productionBrowserSourceMaps: false,
  // The Excel library's unzip dependency names an optional Amazon package the bundler cannot
  // resolve; load it with Node's own require instead.
  serverExternalPackages: ["exceljs", "unzipper"],
  // Don't advertise the framework (and so its version's known issues) on every response.
  poweredByHeader: false,
  // eSSL / ZKTeco firmware hard-codes the "/iclock/…" path (some builds append
  // ".aspx"); map those onto the ADMS route handlers under /api/iclock.
  // PWA: the service worker must never be served stale and may control "/".
  async headers() {
    return [
      {
        // Everything except the receipt document, which /receipts/[id] embeds in a same-origin
        // iframe: config headers replace a route's own, so DENY / frame-ancestors 'none' here
        // would blank the receipt. That route sets SAMEORIGIN and its own strict CSP instead.
        source: "/((?!api/receipts/).*)",
        headers: securityHeaders,
      },
      {
        source: "/api/receipts/:path*",
        headers: [
          ...securityHeaders.filter((h) => h.key !== "X-Frame-Options" && h.key !== "Content-Security-Policy"),
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
      { source: "/manifest.json", headers: [{ key: "Content-Type", value: "application/manifest+json" }] },
    ];
  },
  async rewrites() {
    return [
      // Authenticated devices use /adms/<push-token>/iclock/* (src/app/adms).
      // Legacy token-less paths still route here, but are refused (403) without ?pt=.
      { source: "/iclock/:endpoint(cdata|getrequest|devicecmd).aspx", destination: "/api/iclock/:endpoint" },
      { source: "/iclock", destination: "/api/iclock" },
      { source: "/iclock/:path*", destination: "/api/iclock/:path*" },
    ];
  },
  // Tailwind v4 is compiled by @tailwindcss/postcss (postcss.config.mjs), which both the
  // webpack production build and Turbopack dev use. A Turbopack-only loader left the
  // `next build --webpack` output with raw, unprocessed Tailwind source.
};

export default nextConfig;

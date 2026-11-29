import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // eSSL / ZKTeco firmware hard-codes the "/iclock/…" path (some builds append
  // ".aspx"); map those onto the ADMS route handlers under /api/iclock.
  // PWA: the service worker must never be served stale and may control "/".
  async headers() {
    return [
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
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

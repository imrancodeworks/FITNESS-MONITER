"use client";

import { useEffect } from "react";

/** Registers the member-app service worker (offline card + installability). */
export default function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err: unknown) => {
      console.warn("Service worker registration failed:", err);
    });
  }, []);
  return null;
}

/** Clears cached member pages (called on sign-out so personal data does not linger). */
export async function clearMemberCaches(): Promise<void> {
  if (!("caches" in window)) return;
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith("member-")).map((k) => caches.delete(k)));
}

"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps server-rendered data fresh without a manual reload: re-fetches the current
 * route quietly every `intervalMs` while the tab is visible, and right away when the
 * user returns to the tab. Skips a tick while someone is typing or a dialog is open,
 * so it never disturbs input. URL state (search, filters, page) is untouched.
 */
export default function LiveRefresh({ intervalMs = 30_000 }: { intervalMs?: number }) {
  const router = useRouter();
  const last = useRef(0);

  useEffect(() => {
    last.current = Date.now();
    function busy(): boolean {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable)) return true;
      // Only a dialog the user can actually see counts. Closed drawers stay mounted (inert /
      // aria-hidden), and counting them would pause the refresh forever.
      return [...document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"], dialog[open]')].some(isOpenDialog);
    }
    function isOpenDialog(dialog: Element): boolean {
      if (dialog.closest('[inert], [aria-hidden="true"], [hidden]')) return false;
      const style = getComputedStyle(dialog);
      return style.display !== "none" && style.visibility !== "hidden" && dialog.getClientRects().length > 0;
    }
    function refresh() {
      if (document.visibilityState !== "visible" || !navigator.onLine || busy()) return;
      last.current = Date.now();
      router.refresh();
    }
    const timer = window.setInterval(refresh, intervalMs);
    const onVisible = () => { if (document.visibilityState === "visible" && Date.now() - last.current > 10_000) refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", refresh);
    };
  }, [router, intervalMs]);

  return null;
}

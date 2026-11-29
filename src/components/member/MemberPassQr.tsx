"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { WifiOff } from "lucide-react";

interface Pass {
  token: string;
  expiresAt: number;
}

/**
 * Rotating member pass for kiosk / desk scanning. Refreshes before each
 * 30-second window ends, so a screenshot shared with a friend stops working.
 */
export default function MemberPassQr({ initial }: { initial: Pass }) {
  const router = useRouter();
  const [pass, setPass] = useState<Pass>(initial);
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(() => initial.expiresAt - 30_000);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/m/pass", { cache: "no-store" });
      if (res.status === 401) {
        router.replace("/m/login");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setPass((await res.json()) as Pass);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, [router]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    const wait = Math.max(1000, pass.expiresAt - Date.now() - 1500);
    const id = setTimeout(refresh, wait);
    return () => clearTimeout(id);
  }, [pass, refresh]);

  const secondsLeft = Math.max(0, Math.ceil((pass.expiresAt - now) / 1000));
  const stale = offline && secondsLeft === 0;

  return (
    <div className="flex flex-col items-center gap-2">
      <div className={`rounded-2xl bg-white p-3 transition-opacity ${stale ? "opacity-30" : ""}`}>
        <QRCodeSVG value={pass.token} size={176} level="M" marginSize={1} fgColor="#0a0f1d" bgColor="#ffffff" title="Member pass" />
      </div>
      {stale ? (
        <p className="inline-flex items-center gap-1 text-xs text-amber-300">
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" /> Go online to refresh your pass
        </p>
      ) : (
        <p className="text-[11px] text-slate-400 tabular">Show at the kiosk · refreshes in {secondsLeft}s</p>
      )}
    </div>
  );
}

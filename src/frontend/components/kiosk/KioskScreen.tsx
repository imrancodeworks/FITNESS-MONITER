"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { CheckCircle2, Fingerprint, LogOut, Maximize2, QrCode, ScanLine, ShieldAlert, Smartphone, Volume2, WifiOff } from "lucide-react";
import PassScanner, { type PassScanResult } from "@/frontend/components/kiosk/PassScanner";
import type { KioskEvent, KioskFeed } from "@/backend/kiosk-feed";
import { CHECK_IN_TYPE_LABELS, VERIFIED_STATUS_LABELS } from "@/shared/access";
import { cn } from "@/shared/utils";

const POLL_MS = 3_000;

const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
const clockFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" });

// ─── Web Audio feedback ─────────────────────────────────────

function tone(ctx: AudioContext, freq: number, start: number, dur: number, type: OscillatorType, peak: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

/** Bright two-note rising chime. */
function playChime(ctx: AudioContext) {
  const t = ctx.currentTime;
  tone(ctx, 659.25, t, 0.35, "sine", 0.25); // E5
  tone(ctx, 987.77, t + 0.12, 0.5, "sine", 0.22); // B5
  tone(ctx, 1318.5, t + 0.12, 0.45, "triangle", 0.05); // shimmer
}

/** Low, rough double buzz for denied entries. */
function playBuzz(ctx: AudioContext) {
  const t = ctx.currentTime;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 900;
  filter.connect(ctx.destination);
  for (const offset of [0, 0.22]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(140, t + offset);
    gain.gain.setValueAtTime(0.0001, t + offset);
    gain.gain.exponentialRampToValueAtTime(0.18, t + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.18);
    osc.connect(gain).connect(filter);
    osc.start(t + offset);
    osc.stop(t + offset + 0.2);
  }
}

// ─── UI pieces ──────────────────────────────────────────────

const BADGE: Record<KioskEvent["badge"], { label: string; cls: string; ring: string }> = {
  ACTIVE: { label: "Active", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30", ring: "ring-emerald-500/50" },
  EXPIRING: { label: "Expiring soon", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30", ring: "ring-amber-500/50" },
  DENIED: { label: "Denied", cls: "bg-rose-500/15 text-rose-300 border-rose-500/30", ring: "ring-rose-500/60" },
};

function SourceIcon({ type }: { type: KioskEvent["checkInType"] }) {
  const Icon = type === "BIOMETRIC" ? Fingerprint : type === "KIOSK_QR" ? QrCode : type === "MOBILE_SCAN" ? Smartphone : CheckCircle2;
  return <Icon className="h-3.5 w-3.5" aria-hidden="true" />;
}

function CountdownRing({ expiresAt, offset }: { expiresAt: number; offset: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const remaining = Math.max(0, expiresAt - (now + offset));
  const fraction = Math.min(1, remaining / 15_000);
  const r = 18;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-2 text-sm text-slate-400">
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r={r} fill="none" stroke="#1e293b" strokeWidth="4" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="#22d3ee"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - fraction)}
          transform="rotate(-90 22 22)"
          style={{ transition: "stroke-dashoffset 250ms linear" }}
        />
      </svg>
      <span className="tabular">New code in {Math.ceil(remaining / 1000)}s</span>
    </div>
  );
}

// ─── Screen ─────────────────────────────────────────────────

export default function KioskScreen({ gymName, gymInitials, initialFeed }: { gymName: string; gymInitials: string; initialFeed: KioskFeed }) {
  const [feed, setFeed] = useState<KioskFeed>(initialFeed);
  const [offset, setOffset] = useState(() => initialFeed.serverTime - Date.now());
  const [now, setNow] = useState<Date | null>(null);
  const [started, setStarted] = useState(false);
  const [offline, setOffline] = useState(false);
  const [flash, setFlash] = useState<KioskEvent | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const router = useRouter();
  const audioRef = useRef<AudioContext | null>(null);
  const seenRef = useRef<Set<string>>(new Set(initialFeed.events.map((e) => e.id)));

  useEffect(() => {
    // Clock starts after mount (avoids a server/client time mismatch).
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const poll = useCallback(async () => {
    try {
      const res = await fetch("/api/kiosk/feed", { cache: "no-store" });
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const next = (await res.json()) as KioskFeed;
      setOffline(false);
      setOffset(next.serverTime - Date.now());

      const fresh = next.events.filter((e) => !seenRef.current.has(e.id));
      for (const e of next.events) seenRef.current.add(e.id);
      if (seenRef.current.size > 500) seenRef.current = new Set(next.events.map((e) => e.id));

      if (fresh.length) {
        const newest = fresh[0]!;
        setFlash(newest);
        const ctx = audioRef.current;
        if (ctx && ctx.state === "running") {
          if (fresh.some((e) => e.badge === "DENIED")) playBuzz(ctx);
          else playChime(ctx);
        }
      }
      setFeed(next);
    } catch {
      setOffline(true);
    }
  }, [router]);

  useEffect(() => {
    if (!started) return;
    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    const loop = async () => {
      await poll();
      if (!cancelled) timer = setTimeout(loop, POLL_MS);
    };
    void loop();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [started, poll]);

  const onScanResult = useCallback(
    (r: PassScanResult) => {
      if (r.ok) {
        setScanError(null);
        void poll(); // the new event arrives with chime + welcome toast
      } else {
        setScanError(r.error ?? "Could not read the pass.");
        const ctx = audioRef.current;
        if (ctx && ctx.state === "running") playBuzz(ctx);
      }
    },
    [poll],
  );

  useEffect(() => {
    if (!scanError) return;
    const id = setTimeout(() => setScanError(null), 4000);
    return () => clearTimeout(id);
  }, [scanError]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(id);
  }, [flash]);

  const start = () => {
    // Start first: audio and fullscreen are best-effort and must never block the
    // kiosk (their promises can stay pending in embedded/locked-down browsers).
    setStarted(true);
    try {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        const ctx = audioRef.current ?? new Ctor();
        audioRef.current = ctx;
        ctx.resume().then(() => playChime(ctx)).catch(() => undefined);
      }
    } catch {
      // Audio is optional.
    }
    document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col overflow-hidden bg-[#05080f] text-slate-100"
      style={{
        backgroundImage:
          "radial-gradient(900px 500px at 15% -10%, rgb(6 182 212 / 0.16), transparent 60%), radial-gradient(800px 500px at 110% 110%, rgb(16 185 129 / 0.12), transparent 60%)",
      }}
    >
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-5 sm:px-10">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-emerald-500 text-xl font-black text-slate-950 shadow-[0_0_40px_-6px_rgb(6_182_212/0.7)]">
            {gymInitials}
          </div>
          <div>
            <p className="text-2xl font-bold tracking-tight text-white">{gymName}</p>
            <p className="text-sm text-slate-400">Contactless check-in</p>
          </div>
        </div>
        <div className="text-right">
          <p className="tabular text-3xl font-bold text-white sm:text-4xl" suppressHydrationWarning>
            {now ? clockFmt.format(now) : " "}
          </p>
          <p className="text-sm text-slate-400" suppressHydrationWarning>
            {now ? dateFmt.format(now) : " "}
          </p>
        </div>
      </header>

      <main className="grid min-h-0 flex-1 gap-6 px-6 pb-6 sm:px-10 lg:grid-cols-[1.1fr_1fr]">
        {/* QR */}
        <section className="flex flex-col items-center justify-center rounded-3xl border border-slate-800 bg-slate-950/50 p-6 text-center">
          <p className="text-sm font-semibold tracking-[0.3em] text-cyan-400 uppercase">Scan to check in</p>
          <div className="mt-5 rounded-3xl bg-white p-5 shadow-[0_0_90px_-15px_rgb(6_182_212/0.8)]">
            <QRCodeSVG
              value={feed.qr.url}
              size={320}
              level="M"
              marginSize={1}
              fgColor="#05080f"
              bgColor="#ffffff"
              className="h-[min(38vh,60vw,340px)] w-[min(38vh,60vw,340px)]"
              title="Check-in QR code"
            />
          </div>
          <div className="mt-5">
            <CountdownRing expiresAt={feed.qr.expiresAt} offset={offset} />
          </div>
          <p className="mt-3 max-w-sm text-sm text-slate-400">
            Open your phone camera, scan the code and enter your Member ID or mobile number.
          </p>
          <button
            type="button"
            onClick={() => setScanning(true)}
            className="mt-4 inline-flex h-11 items-center gap-2 rounded-xl border border-cyan-500/40 px-5 text-sm font-semibold text-cyan-300 hover:bg-cyan-500/10"
          >
            <ScanLine className="h-4 w-4" aria-hidden="true" /> Have the Member Pass app? Scan it here
          </button>
        </section>

        {/* Live feed */}
        <section className="flex min-h-0 flex-col rounded-3xl border border-slate-800 bg-slate-950/50 p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Live check-ins</h2>
            {offline ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-amber-400">
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" /> Reconnecting…
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" /> Live
              </span>
            )}
          </div>
          <ul className="space-y-3 overflow-y-auto">
            {feed.events.length === 0 && <li className="py-10 text-center text-slate-500">No check-ins yet today.</li>}
            {feed.events.map((e) => {
              const b = BADGE[e.badge];
              return (
                <li
                  key={e.id}
                  className={cn(
                    "flex items-center gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-3 transition-all",
                    flash?.id === e.id && "animate-fade-in border-slate-600",
                  )}
                >
                  <div className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-800 text-base font-bold ring-2", b.ring)}>
                    {e.initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-semibold text-white">{e.firstName}</p>
                    <p className="flex items-center gap-1.5 text-xs text-slate-400">
                      <SourceIcon type={e.checkInType} /> {CHECK_IN_TYPE_LABELS[e.checkInType]} · {timeFmt.format(new Date(e.at))}
                      {e.planName && <> · {e.planName}</>}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className={cn("inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold", b.cls)}>{b.label}</span>
                    {e.badge === "EXPIRING" && e.daysLeft !== null && (
                      <p className="mt-1 text-[11px] text-amber-400/80">{e.daysLeft <= 0 ? "Ends today" : `${e.daysLeft}d left`}</p>
                    )}
                    {e.badge === "DENIED" && <p className="mt-1 text-[11px] text-rose-400/80">{VERIFIED_STATUS_LABELS[e.verifiedStatus]}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </main>

      {scanning && <PassScanner onClose={() => setScanning(false)} onResult={onScanResult} />}
      {scanError && (
        <div role="alert" className="absolute inset-x-0 top-0 z-30 flex items-center justify-center gap-2 bg-rose-600/95 py-4 text-lg font-semibold text-white">
          <ShieldAlert className="h-6 w-6" aria-hidden="true" /> {scanError}
        </div>
      )}

      {/* Full-width toast for the newest event */}
      {flash && (
        <div
          role="status"
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 py-5 text-2xl font-bold",
            flash.badge === "DENIED" ? "bg-rose-600/90 text-white" : "bg-emerald-500/90 text-slate-950",
          )}
        >
          {flash.badge === "DENIED" ? <ShieldAlert className="h-7 w-7" aria-hidden="true" /> : <CheckCircle2 className="h-7 w-7" aria-hidden="true" />}
          {flash.badge === "DENIED"
            ? `${flash.firstName}: entry denied — ${VERIFIED_STATUS_LABELS[flash.verifiedStatus]}. Please see the front desk.`
            : `Welcome, ${flash.firstName}!`}
        </div>
      )}

      <Link prefetch={false}
        href="/attendance"
        className="absolute top-5 left-1/2 hidden -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-800 px-3 py-1.5 text-xs text-slate-400 opacity-80 transition-opacity hover:opacity-100 sm:inline-flex"
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Exit kiosk
      </Link>

      {/* Start overlay: a user gesture is required to enable audio + fullscreen */}
      {!started && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-6 bg-[#05080f]/95 p-6 text-center backdrop-blur">
          <QrCode className="h-14 w-14 text-cyan-400" aria-hidden="true" />
          <div>
            <h1 className="text-3xl font-bold text-white">Reception Kiosk</h1>
            <p className="mt-2 max-w-md text-slate-400">
              Mount this screen at the entrance. Members scan the rotating QR to check in; biometric gate events appear here live.
            </p>
          </div>
          <button
            type="button"
            onClick={start}
            className="inline-flex h-14 items-center gap-3 rounded-2xl bg-cyan-500 px-8 text-lg font-bold text-slate-950 shadow-[0_0_40px_-6px_rgb(6_182_212/0.8)] hover:bg-cyan-400"
          >
            <Maximize2 className="h-5 w-5" aria-hidden="true" /> Start kiosk
          </button>
          <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> Enables sound feedback and full screen
          </p>
          <Link prefetch={false} href="/attendance" className="text-sm text-slate-500 hover:text-slate-300">
            Back to dashboard
          </Link>
        </div>
      )}
    </div>
  );
}

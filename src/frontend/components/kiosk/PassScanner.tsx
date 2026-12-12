"use client";

import { useEffect, useRef, useState } from "react";
import { CameraOff, Loader2, ScanLine, X } from "lucide-react";

// Minimal typing for the Shape Detection API (Chrome/Edge on Android, ChromeOS, macOS).
interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

function getDetectorCtor(): BarcodeDetectorCtor | null {
  const ctor = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return ctor ?? null;
}

export interface PassScanResult {
  ok: boolean;
  outcome?: string;
  firstName?: string;
  allowed?: boolean;
  reason?: string | null;
  error?: string;
}

/**
 * Camera scanner for member-app passes. Uses the browser's native
 * BarcodeDetector (no extra library); shows a clear message where unsupported.
 */
export default function PassScanner({ onClose, onResult }: { onClose: () => void; onResult: (r: PassScanResult) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(() =>
    getDetectorCtor() ? null : "This browser cannot scan QR codes. Use Chrome on an Android tablet, or ask the member to scan the kiosk QR instead.",
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const Ctor = getDetectorCtor();
    if (!Ctor) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let lastValue = "";
    const detector = new Ctor({ formats: ["qr_code"] });

    const loop = async () => {
      if (stopped) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2) {
        try {
          const codes = await detector.detect(video);
          const value = codes.find((c) => c.rawValue.startsWith("MP1."))?.rawValue;
          if (value && value !== lastValue) {
            lastValue = value;
            setBusy(true);
            const res = await fetch("/api/kiosk/pass", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pass: value }),
            });
            const data = (await res.json()) as PassScanResult;
            setBusy(false);
            onResult(data);
          }
        } catch {
          // transient detection errors are ignored
        }
      }
      timer = setTimeout(loop, 350);
    };

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          void videoRef.current.play();
        }
        void loop();
      })
      .catch(() => setError("Camera permission was denied or no camera is available."));

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult]);

  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-5 bg-[#05080f]/95 p-6 backdrop-blur">
      <button
        type="button"
        onClick={onClose}
        className="absolute top-5 right-5 inline-flex items-center gap-1.5 rounded-full border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:text-white"
      >
        <X className="h-4 w-4" aria-hidden="true" /> Close scanner
      </button>
      <p className="text-sm font-semibold tracking-[0.3em] text-cyan-400 uppercase">Scan member pass</p>
      {error ? (
        <div className="max-w-md text-center text-slate-300">
          <CameraOff className="mx-auto mb-3 h-12 w-12 text-amber-400" aria-hidden="true" />
          {error}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-3xl border-2 border-cyan-500/50 shadow-[0_0_80px_-10px_rgb(6_182_212/0.7)]">
          <video ref={videoRef} playsInline muted className="h-[min(60vh,60vw)] w-[min(60vh,60vw)] scale-x-[-1] object-cover" />
          <ScanLine className="pointer-events-none absolute inset-0 m-auto h-1/2 w-1/2 animate-pulse text-cyan-300/60" aria-hidden="true" />
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-950/50">
              <Loader2 className="h-10 w-10 animate-spin text-white" aria-hidden="true" />
            </div>
          )}
        </div>
      )}
      <p className="max-w-sm text-center text-sm text-slate-400">Members open “Member Pass” on their phone and hold the QR up to the camera.</p>
    </div>
  );
}

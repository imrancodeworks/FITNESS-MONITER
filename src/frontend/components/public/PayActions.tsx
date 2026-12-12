"use client";

import { useActionState, useState, useSyncExternalStore } from "react";
import { QRCodeSVG } from "qrcode.react";
import { CheckCircle2, Copy, Loader2, Smartphone } from "lucide-react";
import { submitPaymentClaim, type PaymentClaimState } from "@/backend/actions/pay-claim";
import { cn } from "@/shared/utils";

type Platform = "android" | "ios" | "desktop";

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "desktop";
}

const noopSubscribe = () => () => {};

/**
 * App-specific UPI intents. All take the same NPCI query string
 * (pa, pn, am, cu, tn); only the scheme/host differs per app.
 */
function appLinks(upiUri: string, platform: Platform) {
  const query = upiUri.slice(upiUri.indexOf("?"));
  return [
    { name: "Google Pay", href: `${platform === "ios" ? "gpay://upi/pay" : "tez://upi/pay"}${query}`, cls: "bg-white text-slate-900" },
    { name: "PhonePe", href: `phonepe://pay${query}`, cls: "bg-[#5f259f] text-white" },
    { name: "Paytm", href: `paytmmp://pay${query}`, cls: "bg-[#00baf2] text-slate-950" },
    { name: "BHIM / Any UPI app", href: upiUri, cls: "bg-slate-800 text-slate-100 border border-slate-700" },
  ];
}

export default function PayActions({
  token,
  upiUri,
  upiId,
  payeeName,
  amountLabel,
}: {
  token: string;
  upiUri: string;
  upiId: string;
  payeeName: string;
  amountLabel: string;
}) {
  const platform = useSyncExternalStore<Platform>(noopSubscribe, detectPlatform, () => "android");
  const [copied, setCopied] = useState(false);
  const [utr, setUtr] = useState("");
  const [state, action, pending] = useActionState<PaymentClaimState, FormData>(submitPaymentClaim, {});

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(upiId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const utrValid = /^\d{12}$/.test(utr);

  return (
    <div className="space-y-5">
      {/* Step 1: pay */}
      <section className="card-surface space-y-4 p-6">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-500 text-xs font-bold text-slate-950">1</span>
          Pay {amountLabel} with any UPI app
        </h2>

        {platform !== "desktop" && (
          <div className="grid grid-cols-2 gap-2">
            {appLinks(upiUri, platform).map((app) => (
              <a
                key={app.name}
                href={app.href}
                className={cn("flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-sm transition-transform active:scale-[0.98]", app.cls)}
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" /> {app.name}
              </a>
            ))}
          </div>
        )}

        <div className="flex flex-col items-center gap-2 pt-1">
          <p className="text-xs text-slate-500">{platform === "desktop" ? "Scan with your phone's UPI app" : "Or scan from another phone"}</p>
          <div className="rounded-2xl bg-white p-3">
            <QRCodeSVG value={upiUri} size={200} level="M" marginSize={1} fgColor="#0a0f1d" bgColor="#ffffff" title={`Pay ${amountLabel} to ${payeeName}`} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[11px] tracking-wider text-slate-500 uppercase">UPI ID · {payeeName}</p>
            <p className="truncate font-mono text-sm text-slate-100">{upiId}</p>
          </div>
          <button
            type="button"
            onClick={copy}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            {copied ? <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? "Copied" : "Copy UPI ID"}
          </button>
        </div>
      </section>

      {/* Step 2: confirm */}
      <section className="card-surface p-6">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-xs font-bold text-slate-950">2</span>
          Share your UTR for instant confirmation
        </h2>
        {state.ok ? (
          <p className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Thanks! The front desk will verify your payment and send your receipt on WhatsApp.
          </p>
        ) : (
          <form action={action} className="mt-4 space-y-3">
            <input type="hidden" name="token" value={token} />
            <label className="block space-y-1.5">
              <span className="text-xs text-slate-400">12-digit UTR / UPI Ref. No. (in your payment app&apos;s transaction details)</span>
              <input
                name="utr"
                value={utr}
                onChange={(e) => setUtr(e.target.value.replace(/\D/g, "").slice(0, 12))}
                inputMode="numeric"
                autoComplete="off"
                placeholder="431298765012"
                className={cn(
                  "h-12 w-full rounded-xl border bg-slate-950/60 px-4 font-mono text-lg tracking-widest text-white focus:ring-2 focus:ring-cyan-500/40 focus:outline-none",
                  utr.length === 0 || utrValid ? "border-slate-700" : "border-amber-500/60",
                )}
              />
              <span className="text-xs text-slate-500 tabular">{utr.length}/12 digits</span>
            </label>
            {state.error && <p role="alert" className="text-sm text-rose-400">{state.error}</p>}
            <button
              type="submit"
              disabled={!utrValid || pending}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Submit UTR
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

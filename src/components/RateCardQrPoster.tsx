"use client";

import { useState, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { QrCode, Copy, Check, Printer, ExternalLink, Sparkles } from "lucide-react";

interface RateCardQrPosterProps {
  gymName: string;
  gymSlug: string;
}

export default function RateCardQrPoster({ gymName, gymSlug }: RateCardQrPosterProps) {
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
  }, []);

  const publicUrl = origin ? `${origin}/join/${gymSlug}` : `/join/${gymSlug}`;

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
      setCopied(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="card-surface p-6 rounded-2xl border border-slate-800 bg-slate-900/60 shadow-lg space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-400 text-xs font-medium mb-1">
            <Sparkles className="h-3.5 w-3.5" /> Walk-In Lead Capture
          </div>
          <h3 className="text-lg font-bold text-white">Public Digital Rate-Card &amp; QR Poster</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Display this QR poster at your front desk or share the link on social media. Visitors register before viewing prices.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={copyToClipboard}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 text-xs font-semibold hover:bg-slate-700 transition-colors"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied!" : "Copy Link"}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 text-xs font-semibold hover:bg-cyan-500/20 transition-colors"
          >
            <Printer className="h-3.5 w-3.5" /> Print Poster
          </button>
          <a
            href={publicUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 text-slate-300 text-xs font-semibold hover:bg-slate-700 transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Preview
          </a>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-6 pt-1">
        {/* Printable QR Card */}
        <div className="p-4 bg-white rounded-2xl shadow-xl flex flex-col items-center text-center shrink-0 border border-slate-200">
          <QRCodeSVG value={publicUrl} size={150} level="H" includeMargin />
          <p className="mt-2 text-[11px] font-bold text-slate-900 tracking-tight">{gymName}</p>
          <p className="text-[9px] text-slate-500 font-medium">Scan to unlock rates</p>
        </div>

        <div className="space-y-3 flex-1 text-xs text-slate-300">
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
              Direct Public Link
            </label>
            <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 font-mono text-cyan-300 break-all select-all">
              {publicUrl}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-400 pt-1">
            <div className="flex items-start gap-1.5">
              <QrCode className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
              <span>Print on front desk standee for instant walk-in registration.</span>
            </div>
            <div className="flex items-start gap-1.5">
              <Sparkles className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>Visitors become leads in your CRM before seeing pricing plans.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

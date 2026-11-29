"use client";

import { Printer } from "lucide-react";

/** Prints the receipt iframe only (not the surrounding dashboard chrome). */
export default function PrintFrameButton({ frameId }: { frameId: string }) {
  const onPrint = () => {
    const frame = document.getElementById(frameId);
    if (frame instanceof HTMLIFrameElement && frame.contentWindow) {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } else {
      window.print();
    }
  };

  return (
    <button
      type="button"
      onClick={onPrint}
      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-400"
    >
      <Printer className="h-4 w-4" aria-hidden="true" />
      Print / Save as PDF
    </button>
  );
}

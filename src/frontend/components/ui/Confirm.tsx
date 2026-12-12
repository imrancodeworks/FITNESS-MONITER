"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal, useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";

export type ConfirmResult = "ok" | "cancel" | "edit";
export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  /** Key facts shown as "label: value" so staff verify before committing. */
  lines?: Array<[string, string]>;
  okLabel?: string;
  cancelLabel?: string;
  /** Adds a third "Edit" button (go back and change the entry). Omit for plain OK / Cancel. */
  editLabel?: string;
  danger?: boolean;
}

interface Pending extends ConfirmOptions { resolve: (r: ConfirmResult) => void }

/**
 * Promise-based confirmation dialog.
 *   const [dialog, ask] = useConfirm();
 *   if ((await ask({ title: "Record payment?", editLabel: "Edit" })) !== "ok") return;
 * Render {dialog} once in the component.
 */
export function useConfirm(): [ReactNode, (options: ConfirmOptions) => Promise<ConfirmResult>] {
  const [pending, setPending] = useState<Pending | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const ask = useCallback((options: ConfirmOptions) => new Promise<ConfirmResult>((resolve) => setPending({ ...options, resolve })), []);
  const close = useCallback((result: ConfirmResult) => { setPending((current) => { current?.resolve(result); return null; }); }, []);

  useEffect(() => {
    if (!pending) return;
    okRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close("cancel"); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, close]);

  // Portal to <body> so a transformed/overflow-clipped ancestor (mobile drawers, cards) can never
  // trap the fixed overlay or let other content sit on top of the buttons.
  const dialog = pending && typeof document !== "undefined" ? createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/60 p-4 print:hidden" onClick={() => close("cancel")}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className="my-auto max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-white/15 bg-[#1f2d3a] p-6 text-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <h2 id="confirm-title" className="text-lg font-semibold">{pending.title}</h2>
        {pending.message && <div className="mt-2 text-sm text-white/70">{pending.message}</div>}
        {pending.lines && pending.lines.length > 0 && (
          <dl className="mt-4 space-y-1 rounded-lg border border-white/10 bg-black/20 p-3 text-sm">
            {pending.lines.map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="text-white/55">{label}</dt><dd className="break-all text-right font-medium">{value || "—"}</dd></div>)}
          </dl>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => close("cancel")} className="h-10 rounded-md border border-white/20 px-4 text-sm hover:bg-white/10">{pending.cancelLabel ?? "Cancel"}</button>
          {pending.editLabel && <button type="button" onClick={() => close("edit")} className="h-10 rounded-md border border-[#FFC300]/50 px-4 text-sm text-[#FFC300] hover:bg-[#FFC300]/10">{pending.editLabel}</button>}
          <button ref={okRef} type="button" onClick={() => close("ok")} className={`h-10 rounded-md px-5 text-sm font-semibold text-white ${pending.danger ? "bg-[#C70039] hover:bg-[#a8002f]" : "bg-[#FF5733] hover:bg-[#e04a2b]"}`}>{pending.okLabel ?? "OK"}</button>
        </div>
      </div>
    </div>,
    document.body,
  ) : null;
  return [dialog, ask];
}

interface ConfirmSubmitProps extends Omit<ConfirmOptions, "lines"> {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  /** Build the verification lines from the live form values. */
  summarize?: (data: FormData) => Array<[string, string]>;
}

/**
 * Drop-in replacement for a submit button inside a <form>. Validates the form,
 * shows the confirmation (OK / Cancel / optional Edit) and only then submits.
 * "Edit" returns the cursor to the first field so the entry can be corrected.
 */
export function ConfirmSubmit({ children, className, disabled, summarize, ...options }: ConfirmSubmitProps) {
  const [dialog, ask] = useConfirm();
  const [busy, setBusy] = useState(false);
  // While the form is being saved the button spins and cannot be pressed again.
  const { pending } = useFormStatus();
  return (
    <>
      <button
        type="submit"
        disabled={disabled || busy || pending}
        aria-busy={pending}
        className={className}
        onClick={async (event) => {
          // Covers mouse clicks AND Enter-key implicit submission (the browser clicks the default submit button).
          event.preventDefault();
          const form = event.currentTarget.form;
          if (!form || !form.reportValidity()) return;
          setBusy(true);
          const result = await ask({ ...options, lines: summarize?.(new FormData(form)) });
          setBusy(false);
          if (result === "ok") form.requestSubmit();
          else if (result === "edit") form.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), select, textarea")?.focus();
        }}
      >
        {pending && <Loader2 className="mr-2 inline h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
        {children}
      </button>
      {dialog}
    </>
  );
}

/** Banner shown after a successful operation (?done=...); "Done" dismisses it. */
export function CompletionBanner({ message }: { message: string }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DAF7A6]/40 bg-[#DAF7A6]/10 px-4 py-3 text-sm text-[#DAF7A6] print:hidden">
      <span>✓ {message}</span>
      <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-md bg-[#DAF7A6] px-4 text-sm font-semibold text-[#18232E]">Done</button>
    </div>
  );
}

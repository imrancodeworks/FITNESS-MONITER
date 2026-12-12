"use client";
import { ConfirmSubmit } from "@/frontend/components/ui/Confirm";


import Link from "next/link";
import { useActionState, useEffect, useId, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Copy,
  CreditCard,
  Landmark,
  Loader2,
  Maximize2,
  QrCode,
  Repeat,
  Split,
  X,
  XCircle,
} from "lucide-react";

import { recordPayment, type RecordPaymentState } from "@/backend/actions/payment";
import IdempotencyKeyInput from "@/frontend/components/IdempotencyKeyInput";
import { cn } from "@/shared/utils";
import {
  GYM_GST_RATE,
  PAYMENT_MODE_LABELS,
  buildUpiUri,
  computeInclusiveGst,
  formatINR,
  isUpiMode,
  round2,
  validateReference,
  type PaymentModeValue,
} from "@/shared/payments";

export interface DeskPaymentFormProps {
  /** What is being paid for: a membership (fees/dues) or a PT package. */
  target: { kind: "MEMBERSHIP" | "PT"; id: string };
  memberProfileId: string;
  memberCode: string;
  memberName: string;
  balance: number;
  today: string;
  gym: {
    name: string;
    upiId: string;
    upiMerchantName: string;
    gstRegistered: boolean;
  };
  /** Prefill from a member-submitted UTR claim (tap-to-pay page). */
  prefill?: { amount: number; reference: string; claimId: string };
}

const MODE_OPTIONS: { value: PaymentModeValue; icon: typeof Banknote }[] = [
  { value: "CASH", icon: Banknote },
  { value: "UPI_QR", icon: QrCode },
  { value: "UPI_AUTOPAY", icon: Repeat },
  { value: "CARD", icon: CreditCard },
  { value: "NETBANKING", icon: Landmark },
];

const REFERENCE_HINT: Record<PaymentModeValue, string> = {
  CASH: "Optional — manual receipt book no.",
  UPI_QR: "12-digit UPI UTR from the payer's app",
  UPI_AUTOPAY: "12-digit UTR of the AutoPay debit",
  CARD: "6–12 char approval code / RRN",
  NETBANKING: "IMPS / NEFT / RTGS UTR",
};

/** Parses a rupee input; empty / invalid → 0. */
function toAmount(v: string): number {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
}

const inputBase =
  "w-full h-11 rounded-lg border bg-slate-950/60 px-3 text-sm text-slate-100 transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500/40";

export default function DeskPaymentForm({
  target,
  memberProfileId,
  memberCode,
  memberName,
  balance,
  today,
  gym,
  prefill,
}: DeskPaymentFormProps) {
  const [state, formAction, isPending] = useActionState<RecordPaymentState, FormData>(recordPayment, {});
  const ids = useId();

  const [mode, setMode] = useState<PaymentModeValue>(prefill || gym.upiId ? "UPI_QR" : "CASH");
  const [isSplit, setIsSplit] = useState(false);
  const [amount, setAmount] = useState(
    prefill ? Math.min(prefill.amount, balance).toFixed(2) : balance > 0 ? balance.toFixed(2) : "",
  );
  const [splitCash, setSplitCash] = useState("");
  const [splitUpi, setSplitUpi] = useState(balance > 0 ? balance.toFixed(2) : "");
  const [upiTouched, setUpiTouched] = useState(false);
  const [reference, setReference] = useState(prefill?.reference ?? "");
  const [refTouched, setRefTouched] = useState(false);
  const [deskMode, setDeskMode] = useState(false);
  const [copied, setCopied] = useState(false);

  const effectiveMode: PaymentModeValue = isSplit ? "UPI_QR" : mode;
  const cash = toAmount(splitCash);
  const upi = toAmount(splitUpi);
  const total = isSplit ? round2(cash + upi) : toAmount(amount);
  const remaining = round2(balance - total);
  const overCollected = remaining < -0.001;

  const qrAmount = isSplit ? upi : total;
  const showQr = (isSplit || mode === "UPI_QR") && gym.upiId.length > 0 && qrAmount > 0;
  const upiUri = useMemo(
    () =>
      buildUpiUri({
        upiId: gym.upiId,
        payeeName: gym.upiMerchantName || gym.name,
        amount: qrAmount,
        note: `${target.kind === "PT" ? "PT" : "Fee"}_${memberCode}`,
      }),
    [gym.upiId, gym.upiMerchantName, gym.name, qrAmount, memberCode, target.kind],
  );

  const refError = validateReference(reference, effectiveMode);
  const showRefError = refError !== null && (refTouched || reference.length >= 12);
  const refOk = reference.trim().length > 0 && refError === null;

  const gst = computeInclusiveGst(total, gym.gstRegistered ? GYM_GST_RATE : 0);

  const splitInvalid = isSplit && (cash <= 0 || upi <= 0);
  const canSubmit = balance > 0 && total > 0 && !overCollected && !splitInvalid && refError === null && !isPending;

  // Esc closes desk mode.
  useEffect(() => {
    if (!deskMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDeskMode(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [deskMode]);

  const onCashChange = (v: string) => {
    setSplitCash(v);
    if (!upiTouched) {
      const rest = round2(balance - toAmount(v));
      setSplitUpi(rest > 0 ? rest.toFixed(2) : "");
    }
  };

  const toggleSplit = () => {
    const next = !isSplit;
    setIsSplit(next);
    if (next) {
      setSplitCash("");
      setSplitUpi(balance > 0 ? balance.toFixed(2) : "");
      setUpiTouched(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(upiUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const fieldError = state.fieldErrors ?? {};

  return (
    <>
      <form action={formAction} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <input type="hidden" name={target.kind === "PT" ? "ptPackageId" : "membershipId"} value={target.id} />
        <input type="hidden" name="mode" value={effectiveMode} />
        <input type="hidden" name="isSplitPayment" value={isSplit ? "true" : "false"} />
        {prefill && <input type="hidden" name="claimId" value={prefill.claimId} />}
        <IdempotencyKeyInput />

        {/* ── Left: collection details ── */}
        <div className="card-surface space-y-6 p-5 md:p-6">
          {state.error && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {state.error}
            </div>
          )}

          {/* Mode selector */}
          <fieldset disabled={isSplit} className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-slate-300">Payment mode</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {MODE_OPTIONS.map(({ value, icon: Icon }) => {
                const active = !isSplit && mode === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setMode(value)}
                    aria-pressed={active}
                    className={cn(
                      "flex flex-col items-center gap-1.5 rounded-lg border px-2 py-3 text-xs font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40",
                      active
                        ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-300 shadow-glow"
                        : "border-slate-800 bg-slate-900/50 text-slate-400 hover:border-slate-700 hover:text-slate-200",
                    )}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    {PAYMENT_MODE_LABELS[value]}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Split toggle */}
          <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/40 px-4 py-3">
            <div className="flex items-center gap-3">
              <Split className="h-5 w-5 text-amber-400" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-slate-200">Split payment</p>
                <p className="text-xs text-slate-500">Part cash, part UPI — e.g. ₹1,000 cash + ₹2,500 UPI</p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isSplit}
              aria-label="Split payment between cash and UPI"
              onClick={toggleSplit}
              className={cn(
                "relative h-6 w-11 shrink-0 rounded-full transition-colors",
                isSplit ? "bg-amber-500" : "bg-slate-700",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
                  isSplit && "translate-x-5",
                )}
              />
            </button>
          </div>

          {/* Amounts */}
          {isSplit ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor={`${ids}-cash`} className="flex items-center gap-1.5 text-sm font-medium text-slate-300">
                  <Banknote className="h-4 w-4 text-emerald-400" aria-hidden="true" /> Cash portion (₹)
                </label>
                <input
                  id={`${ids}-cash`}
                  name="splitCashAmount"
                  type="number"
                  inputMode="decimal"
                  min="0.01"
                  step="0.01"
                  value={splitCash}
                  onChange={(e) => onCashChange(e.target.value)}
                  placeholder="1000"
                  required
                  className={cn(inputBase, fieldError.splitCashAmount ? "border-rose-500" : "border-slate-700")}
                />
                {fieldError.splitCashAmount && <p className="text-xs text-rose-400">{fieldError.splitCashAmount}</p>}
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`${ids}-upi`} className="flex items-center gap-1.5 text-sm font-medium text-slate-300">
                  <QrCode className="h-4 w-4 text-cyan-400" aria-hidden="true" /> UPI portion (₹)
                </label>
                <input
                  id={`${ids}-upi`}
                  name="splitUpiAmount"
                  type="number"
                  inputMode="decimal"
                  min="0.01"
                  step="0.01"
                  value={splitUpi}
                  onChange={(e) => {
                    setUpiTouched(true);
                    setSplitUpi(e.target.value);
                  }}
                  required
                  className={cn(inputBase, fieldError.splitUpiAmount ? "border-rose-500" : "border-slate-700")}
                />
                {fieldError.splitUpiAmount && <p className="text-xs text-rose-400">{fieldError.splitUpiAmount}</p>}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor={`${ids}-amount`} className="text-sm font-medium text-slate-300">
                Amount received (₹) <span className="text-rose-400">*</span>
              </label>
              <input
                id={`${ids}-amount`}
                name="amount"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                max={balance > 0 ? balance : undefined}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                className={cn(inputBase, "text-lg font-semibold", fieldError.amount ? "border-rose-500" : "border-slate-700")}
              />
              {fieldError.amount && <p className="text-xs text-rose-400">{fieldError.amount}</p>}
            </div>
          )}

          {/* Live balance meter */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Due</p>
                <p className="tabular mt-1 font-semibold text-slate-200">{formatINR(balance)}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">Collecting</p>
                <p className="tabular mt-1 font-semibold text-cyan-300">{formatINR(total)}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  {overCollected ? "Over by" : "Remaining"}
                </p>
                <p
                  className={cn(
                    "tabular mt-1 font-semibold",
                    overCollected ? "text-rose-400" : remaining > 0 ? "text-amber-400" : "text-emerald-400",
                  )}
                >
                  {formatINR(Math.abs(remaining))}
                </p>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className={cn("h-full rounded-full transition-all", overCollected ? "bg-rose-500" : "bg-gradient-to-r from-cyan-500 to-emerald-500")}
                style={{ width: `${balance > 0 ? Math.min(100, (total / balance) * 100) : 0}%` }}
              />
            </div>
            {isSplit && (
              <p className="mt-3 text-xs text-slate-400">
                Breakdown: <span className="text-emerald-400">{formatINR(cash)} cash</span> +{" "}
                <span className="text-cyan-400">{formatINR(upi)} UPI</span>
                {remaining > 0.001 && <> — {formatINR(remaining)} will remain as dues</>}
              </p>
            )}
            {overCollected && (
              <p className="mt-3 flex items-center gap-1.5 text-xs text-rose-400">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Amount exceeds the outstanding balance.
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* UTR / reference */}
            <div className="space-y-1.5">
              <label htmlFor={`${ids}-ref`} className="text-sm font-medium text-slate-300">
                {isUpiMode(effectiveMode) ? "UPI UTR / Ref. No." : "Reference No."}{" "}
                <span className="text-slate-500">(optional)</span>
              </label>
              <div className="relative">
                <input
                  id={`${ids}-ref`}
                  name="referenceNumber"
                  value={reference}
                  onChange={(e) => {
                    const v = isUpiMode(effectiveMode) ? e.target.value.replace(/\D/g, "").slice(0, 12) : e.target.value.toUpperCase();
                    setReference(v);
                  }}
                  onBlur={() => setRefTouched(true)}
                  inputMode={isUpiMode(effectiveMode) ? "numeric" : "text"}
                  autoComplete="off"
                  placeholder={isUpiMode(effectiveMode) ? "e.g. 431298765012" : ""}
                  aria-invalid={showRefError}
                  aria-describedby={`${ids}-ref-hint`}
                  className={cn(
                    inputBase,
                    "pr-9 font-mono tracking-wider",
                    showRefError || fieldError.referenceNumber
                      ? "border-rose-500"
                      : refOk
                        ? "border-emerald-500/60"
                        : "border-slate-700",
                  )}
                />
                {refOk && <CheckCircle2 className="absolute top-3 right-3 h-5 w-5 text-emerald-400" aria-hidden="true" />}
                {showRefError && <XCircle className="absolute top-3 right-3 h-5 w-5 text-rose-400" aria-hidden="true" />}
              </div>
              <p id={`${ids}-ref-hint`} className={cn("text-xs", showRefError ? "text-rose-400" : "text-slate-500")}>
                {showRefError ? refError : fieldError.referenceNumber ?? REFERENCE_HINT[effectiveMode]}
                {isUpiMode(effectiveMode) && !showRefError && reference.length > 0 && reference.length < 12 && (
                  <span className="ml-1 text-slate-400">({reference.length}/12)</span>
                )}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`${ids}-date`} className="text-sm font-medium text-slate-300">
                Payment date
              </label>
              <input
                id={`${ids}-date`}
                name="date"
                type="date"
                defaultValue={today}
                max={today}
                required
                className={cn(inputBase, "border-slate-700")}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={`${ids}-notes`} className="text-sm font-medium text-slate-300">
              Notes <span className="text-slate-500">(optional)</span>
            </label>
            <textarea
              id={`${ids}-notes`}
              name="notes"
              rows={2}
              maxLength={500}
              placeholder="Any additional details…"
              className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            />
          </div>

          {gym.gstRegistered && total > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-xs text-slate-400">
              <p className="mb-1 font-medium text-slate-300">GST (inclusive, SAC 999723)</p>
              <div className="tabular flex flex-wrap gap-x-4 gap-y-1">
                <span>Taxable: {formatINR(gst.baseAmount)}</span>
                <span>CGST 9%: {formatINR(gst.cgstAmount)}</span>
                <span>SGST 9%: {formatINR(gst.sgstAmount)}</span>
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse gap-3 border-t border-slate-800 pt-5 sm:flex-row sm:justify-end">
            <Link prefetch={false}
              href={`/members/${memberProfileId}`}
              className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-700 px-5 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-800"
            >
              Cancel
            </Link>
            <ConfirmSubmit title="Record this payment?" message="Please verify the amount before confirming." editLabel="Edit" okLabel="Yes, record" disabled={!canSubmit} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-6 text-sm font-semibold text-slate-950 shadow-[0_8px_24px_-8px_rgb(16_185_129/0.7)] transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40" summarize={() => [["Amount", formatINR(total)]]}>
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              {isPending ? "Saving…" : `Confirm ${formatINR(total)}`}
            </ConfirmSubmit>
          </div>
        </div>

        {/* ── Right: UPI QR ── */}
        <aside className="card-surface flex flex-col items-center gap-4 p-5 text-center lg:sticky lg:top-6 lg:self-start">
          <div className="flex w-full items-center justify-between">
            <p className="text-sm font-semibold text-slate-200">Desk UPI QR</p>
            <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] font-medium tracking-wider text-slate-400 uppercase">
              GPay · PhonePe · Paytm
            </span>
          </div>

          {!gym.upiId ? (
            <div className="flex w-full flex-col items-center gap-3 rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 p-6 text-sm text-amber-300">
              <QrCode className="h-10 w-10" aria-hidden="true" />
              <p>Add your gym&apos;s UPI ID to generate payment QR codes.</p>
              <Link prefetch={false} href="/settings" className="text-xs font-semibold text-cyan-400 hover:underline">
                Open Gym Settings →
              </Link>
            </div>
          ) : showQr ? (
            <>
              <div className="rounded-2xl bg-white p-3 shadow-[0_0_40px_-10px_rgb(6_182_212/0.6)]">
                <QRCodeSVG value={upiUri} size={216} level="M" marginSize={1} fgColor="#0a0f1d" bgColor="#ffffff" title={`Pay ${formatINR(qrAmount)} to ${gym.name}`} />
              </div>
              <div>
                <p className="tabular text-2xl font-bold text-white">{formatINR(qrAmount)}</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  to <span className="font-medium text-slate-300">{gym.upiMerchantName || gym.name}</span>
                </p>
                <p className="font-mono text-[11px] text-slate-500">{gym.upiId}</p>
              </div>
              <div className="flex w-full gap-2">
                <button
                  type="button"
                  onClick={() => setDeskMode(true)}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-cyan-500 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-400"
                >
                  <Maximize2 className="h-4 w-4" aria-hidden="true" /> Desk Mode
                </button>
                <button
                  type="button"
                  onClick={copyLink}
                  title="Copy UPI payment link"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
                >
                  {copied ? <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  <span className="sr-only">Copy UPI link</span>
                </button>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                After the member pays, enter the 12-digit UTR shown in their UPI app for reconciliation.
              </p>
            </>
          ) : (
            <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-slate-700 p-6 text-sm text-slate-400">
              <QrCode className="h-10 w-10 text-slate-600" aria-hidden="true" />
              <p>
                {isUpiMode(effectiveMode) || isSplit
                  ? "Enter an amount to generate the QR."
                  : `QR is shown for UPI (QR) and split payments. Current mode: ${PAYMENT_MODE_LABELS[effectiveMode]}.`}
              </p>
            </div>
          )}
        </aside>
      </form>

      {/* ── Desk Mode: full-screen, member-facing QR ── */}
      {deskMode && showQr && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Scan to pay"
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#0a0f1d] p-6"
          style={{
            backgroundImage:
              "radial-gradient(800px 400px at 50% 0%, rgb(6 182 212 / 0.18), transparent 70%), radial-gradient(600px 300px at 50% 100%, rgb(16 185 129 / 0.12), transparent 70%)",
          }}
        >
          <button
            type="button"
            onClick={() => setDeskMode(false)}
            className="absolute top-4 right-4 inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" /> Close <kbd className="hidden text-[10px] text-slate-500 sm:inline">Esc</kbd>
          </button>

          <p className="text-sm font-semibold tracking-[0.25em] text-cyan-400 uppercase">Scan &amp; Pay</p>
          <h2 className="mt-2 text-center text-2xl font-bold text-white sm:text-3xl">{gym.name}</h2>

          <div className="mt-6 rounded-3xl bg-white p-4 shadow-[0_0_80px_-10px_rgb(6_182_212/0.7)] sm:p-5">
            <QRCodeSVG
              value={upiUri}
              size={320}
              level="M"
              marginSize={1}
              fgColor="#0a0f1d"
              bgColor="#ffffff"
              className="h-[min(70vw,52vh)] w-[min(70vw,52vh)]"
              title={`Pay ${formatINR(qrAmount)} to ${gym.name}`}
            />
          </div>

          <p className="tabular mt-6 text-5xl font-extrabold text-white sm:text-6xl">{formatINR(qrAmount)}</p>
          <p className="mt-2 text-sm text-slate-400">
            {target.kind === "PT" ? "Personal training fee for" : "Membership fee for"} <span className="font-medium text-slate-200">{memberName}</span> · {memberCode}
          </p>
          <p className="mt-4 rounded-full border border-slate-700 px-4 py-1.5 text-xs text-slate-400">
            Open GPay, PhonePe, Paytm or any UPI app → Scan QR
          </p>
        </div>
      )}
    </>
  );
}

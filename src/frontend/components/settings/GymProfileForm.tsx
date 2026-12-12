"use client";
import { ConfirmSubmit } from "@/frontend/components/ui/Confirm";


import { useActionState } from "react";
import { CheckCircle2, Loader2, Save } from "lucide-react";
import { updateGymSettings, type GymProfileState } from "@/backend/actions/settings";
import { cn } from "@/shared/utils";

export interface GymProfileFormProps {
  gym: {
    name: string;
    phone: string;
    email: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
    gstin: string;
    upiId: string;
    upiMerchantName: string;
  };
  currency: string;
  receiptFooter: string;
  expiryWarningDays: string;
}

const input =
  "w-full h-10 rounded-lg border bg-slate-950/60 px-3 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/40";

function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-slate-300">{label}</span>
      {children}
      {error ? <span className="block text-xs text-rose-400">{error}</span> : hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

export default function GymProfileForm({ gym, currency, receiptFooter, expiryWarningDays }: GymProfileFormProps) {
  const [state, action, pending] = useActionState<GymProfileState, FormData>(updateGymSettings, {});
  const fe = state.fieldErrors ?? {};
  const border = (err?: string) => (err ? "border-rose-500" : "border-slate-700");

  return (
    <form action={action} className="space-y-4 p-6">
      {state.error && <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{state.error}</p>}
      {state.ok && (
        <p className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Gym profile saved.
        </p>
      )}

      <Field label="Gym name" error={fe.name}>
        <input name="gymName" defaultValue={gym.name} required className={cn(input, border(fe.name))} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Phone">
          <input name="gymPhone" type="tel" defaultValue={gym.phone} className={cn(input, border())} />
        </Field>
        <Field label="Email" error={fe.email}>
          <input name="gymEmail" type="email" defaultValue={gym.email} className={cn(input, border(fe.email))} />
        </Field>
      </div>
      <Field label="Address">
        <textarea
          name="gymAddress"
          rows={2}
          defaultValue={gym.address}
          className="w-full resize-none rounded-lg border border-slate-700 bg-slate-950/60 p-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none"
        />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="City">
          <input name="city" defaultValue={gym.city} className={cn(input, border())} />
        </Field>
        <Field label="State">
          <input name="state" defaultValue={gym.state} placeholder="Karnataka" className={cn(input, border())} />
        </Field>
        <Field label="PIN code" error={fe.pincode}>
          <input name="pincode" inputMode="numeric" maxLength={6} defaultValue={gym.pincode} className={cn(input, border(fe.pincode))} />
        </Field>
      </div>

      <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-4">
        <p className="mb-3 text-xs font-semibold tracking-wider text-cyan-400 uppercase">UPI &amp; GST</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="UPI ID (VPA)" error={fe.upiId} hint="Used to generate desk payment QR codes.">
            <input name="upiId" defaultValue={gym.upiId} placeholder="fitzone@okaxis" autoComplete="off" className={cn(input, "font-mono", border(fe.upiId))} />
          </Field>
          <Field label="UPI merchant / payee name" hint="Shown in the member's UPI app.">
            <input name="upiMerchantName" defaultValue={gym.upiMerchantName} placeholder="FitZone Fitness" className={cn(input, border())} />
          </Field>
          <Field label="GSTIN (optional)" error={fe.gstin} hint="When set, receipts become tax invoices with 9% CGST + 9% SGST.">
            <input
              name="gstin"
              defaultValue={gym.gstin}
              maxLength={15}
              placeholder="29ABCDE1234F1Z5"
              autoComplete="off"
              className={cn(input, "font-mono uppercase", border(fe.gstin))}
            />
          </Field>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Currency symbol">
          <input name="currency" defaultValue={currency} className={cn(input, border())} />
        </Field>
        <Field label="Expiry warning (days)">
          <input type="number" min={1} name="expiryWarningDays" defaultValue={expiryWarningDays} className={cn(input, border())} />
        </Field>
      </div>
      <Field label="Receipt footer text">
        <input name="receiptFooter" defaultValue={receiptFooter} className={cn(input, border())} />
      </Field>

      <ConfirmSubmit title="Save gym profile?" message="These details appear on receipts and invoices." editLabel="Edit" okLabel="Save" disabled={pending} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-brand-400 disabled:opacity-50">
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
        Save Gym Profile
      </ConfirmSubmit>
    </form>
  );
}

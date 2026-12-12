"use client";
import { istTodayKey } from "@/shared/ist-date";

import { useActionState, useState, useMemo } from "react";
import { createMember, type MemberFormState } from "@/backend/actions/member";
import IdempotencyKeyInput from "@/frontend/components/IdempotencyKeyInput";
import { useRouter } from "next/navigation";
import { ConfirmSubmit } from "@/frontend/components/ui/Confirm";


type Plan = {
  id: string;
  name: string;
  fee: number;
  durationMonths: number | null;
  durationDays?: number | null;
  durationUnit?: string;
};

export default function AddMemberForm({
  plans,
  nextMemberId,
  admissionFeeEnabled,
  admissionFeeAmount,
  prefill,
  activeMembers,
  referralEnabled = true,
}: {
  plans: Plan[];
  nextMemberId: string;
  admissionFeeEnabled: boolean;
  admissionFeeAmount: number;
  /** Pre-fill from a CRM lead being converted ("Convert to member"). */
  prefill?: { leadId: string; fullName: string; phone: string; email: string; notes: string };
  activeMembers?: { id: string; fullName: string; memberId: string }[];
  referralEnabled?: boolean;
}) {
  const [state, formAction, isPending] = useActionState<MemberFormState, FormData>(createMember, {});
  const router = useRouter();
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [discount, setDiscount] = useState<number>(0);
  const [amountPaid, setAmountPaid] = useState<number | "">("");

  const selectedPlan = useMemo(() => plans.find(p => p.id === selectedPlanId), [selectedPlanId, plans]);
  
  const planFee = selectedPlan ? selectedPlan.fee : 0;
  const admissionFee = admissionFeeEnabled ? admissionFeeAmount : 0;
  const totalDue = planFee + admissionFee - discount;
  const balance = totalDue - (typeof amountPaid === 'number' ? amountPaid : 0);

  const today = istTodayKey();

  return (
    <form action={formAction} className="space-y-6">
      {prefill && <input type="hidden" name="leadId" value={prefill.leadId} />}
      <IdempotencyKeyInput />
      {state.error && (
        <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
          {state.error}
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <label htmlFor="memberId" className="text-sm font-medium">Member ID</label>
          <input 
            id="memberId" name="memberId" defaultValue={nextMemberId} required
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="fullName" className="text-sm font-medium">Full Name <span className="text-rose-500">*</span></label>
          <input 
            id="fullName" name="fullName" required placeholder="John Doe" defaultValue={prefill?.fullName}
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          />
        </div>
        
        <div className="space-y-2">
          <label htmlFor="phoneNumber" className="text-sm font-medium">Phone Number <span className="text-rose-500">*</span></label>
          <input 
            id="phoneNumber" name="phoneNumber" type="tel" required placeholder="9876543210" defaultValue={prefill?.phone}
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="emailAddress" className="text-sm font-medium">Email Address</label>
          <input 
            id="emailAddress" name="emailAddress" type="email" placeholder="john@example.com" defaultValue={prefill?.email}
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          />
        </div>
        <div className="col-span-1 md:col-span-2 space-y-2">
          <label htmlFor="address" className="text-sm font-medium">Address</label>
          <input 
            id="address" name="address" placeholder="123 Gym Street"
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          />
        </div>

        <div className="col-span-1 md:col-span-2 space-y-2">
          <label htmlFor="notes" className="text-sm font-medium">Notes</label>
          <textarea
            id="notes" name="notes" rows={2} defaultValue={prefill?.notes}
            placeholder="Goals, injuries, timing preference…"
            className="w-full bg-background border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
        </div>

        <div className="col-span-1 md:col-span-2"><h3 className="text-lg font-semibold">Body metrics &amp; goals</h3></div>
        <div className="space-y-2"><label htmlFor="heightCm" className="text-sm font-medium">Height (cm)</label><input id="heightCm" name="heightCm" type="number" min="50" max="260" step="0.1" className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm" /></div>
        <div className="space-y-2"><label htmlFor="weightKg" className="text-sm font-medium">Weight (kg)</label><input id="weightKg" name="weightKg" type="number" min="20" max="350" step="0.1" className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm" /></div>
        <div className="space-y-2"><label htmlFor="fitnessGoal" className="text-sm font-medium">Fitness goal</label><select id="fitnessGoal" name="fitnessGoal" className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm"><option value="">Not set</option>{["FAT_LOSS","MUSCLE_GAIN","MAINTENANCE","STRENGTH","GENERAL_FITNESS"].map((v)=><option key={v} value={v}>{v.replaceAll("_"," ")}</option>)}</select></div>
        <div className="space-y-2"><label htmlFor="dietPreference" className="text-sm font-medium">Diet preference</label><select id="dietPreference" name="dietPreference" className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm"><option value="">Not set</option>{["VEG","NON_VEG","EGGETARIAN","VEGAN"].map((v)=><option key={v} value={v}>{v.replaceAll("_"," ")}</option>)}</select></div>

        {referralEnabled && <div className="col-span-1 md:col-span-2 space-y-2">
          <label htmlFor="referredByMemberId" className="text-sm font-medium">Referred By Existing Member (Optional)</label>
          <select
            id="referredByMemberId"
            name="referredByMemberId"
            defaultValue=""
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            <option value="">None / Walk-in / Self</option>
            {activeMembers?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName} ({m.memberId})
              </option>
            ))}
          </select>
        </div>}

        <div className="col-span-1 md:col-span-2">
          <hr className="border-border my-2" />
          <h3 className="text-lg font-semibold mt-4 mb-2">Membership Details</h3>
        </div>

        <div className="space-y-2">
          <label htmlFor="planId" className="text-sm font-medium">Membership Plan <span className="text-rose-500">*</span></label>
          <select 
            id="planId" name="planId" required
            value={selectedPlanId}
            onChange={(e) => setSelectedPlanId(e.target.value)}
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          >
            <option value="">Select a plan</option>
            {plans.map(plan => {
              const durationLabel =
                plan.durationUnit === "DAYS" || (!plan.durationMonths && Boolean(plan.durationDays))
                  ? `${plan.durationDays} days`
                  : `${plan.durationMonths}m`;
              return (
                <option key={plan.id} value={plan.id}>
                  {plan.name} ({durationLabel}) - ₹{plan.fee}
                </option>
              );
            })}
          </select>
        </div>
        <div className="space-y-2">
          <label htmlFor="startDate" className="text-sm font-medium">Start Date <span className="text-rose-500">*</span></label>
          <input 
            id="startDate" name="startDate" type="date" defaultValue={today} required
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          />
        </div>

        <div className="col-span-1 md:col-span-2">
          <div className="bg-muted/50 p-4 rounded-md border border-border space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Membership Fee</span>
              <span className="font-medium">₹{planFee}</span>
              <input type="hidden" name="membershipFee" value={planFee} />
            </div>
            {admissionFeeEnabled && (
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Admission Fee (One-time)</span>
                <span className="font-medium">₹{admissionFeeAmount}</span>
                <input type="hidden" name="admissionFee" value={admissionFeeAmount} />
              </div>
            )}
            <div className="flex justify-between items-center pt-2 border-t border-border/50">
              <span className="text-muted-foreground">Discount</span>
              <div className="flex items-center">
                <span className="mr-2">₹</span>
                <input 
                  type="number" name="discount" min="0" max={planFee + admissionFee}
                  value={discount}
                  onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                  className="w-24 bg-background border border-border rounded-md h-8 px-2 text-right focus:outline-none focus:ring-1 focus:ring-brand-500" 
                />
              </div>
            </div>
            <div className="flex justify-between items-center pt-2 border-t border-border font-bold text-base">
              <span>Total Amount Due</span>
              <span>₹{Math.max(0, totalDue)}</span>
            </div>
          </div>
        </div>

        <div className="col-span-1 md:col-span-2">
          <hr className="border-border my-2" />
          <h3 className="text-lg font-semibold mt-4 mb-2">Payment</h3>
        </div>

        <div className="space-y-2">
          <label htmlFor="amountPaid" className="text-sm font-medium">Amount Paid Now (₹)</label>
          <input 
            id="amountPaid" name="amountPaid" type="number" min="0" max={totalDue} step="0.01"
            value={amountPaid}
            onChange={(e) => setAmountPaid(e.target.value ? parseFloat(e.target.value) : "")}
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="paymentMethod" className="text-sm font-medium">Payment Method</label>
          <select 
            id="paymentMethod" name="paymentMethod"
            className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500" 
          >
            <option value="CASH">Cash</option>
            <option value="UPI">UPI</option>
            <option value="BANK">Bank Transfer</option>
          </select>
        </div>

        <div className="col-span-1 md:col-span-2 flex items-center justify-between p-4 bg-slate-900/60 border border-slate-800 rounded-md">
          <span className="font-medium text-slate-300">Calculated Outstanding Balance:</span>
          <span className={`font-bold text-lg ${balance > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
            ₹{Math.max(0, balance)}
          </span>
        </div>
      </div>

      <div className="flex justify-end pt-4 border-t border-border gap-4">
        <button type="button" onClick={() => router.back()} className="px-4 py-2 text-sm font-medium border border-border rounded-md hover:bg-slate-800/70 transition-colors">
          Cancel
        </button>
        <ConfirmSubmit
          title="Register this member?"
          message="Please verify the details before saving."
          editLabel="Edit"
          okLabel="Yes, register"
          disabled={isPending}
          className="px-4 py-2 text-sm font-medium bg-brand-500 text-white rounded-md hover:bg-brand-600 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
          summarize={(fd) => [["Name", String(fd.get("fullName") ?? "")], ["Phone", String(fd.get("phoneNumber") ?? "")], ["Plan", plans.find((pl) => pl.id === fd.get("planId"))?.name ?? ""], ["Start date", String(fd.get("startDate") ?? "")], ["Paid now", `Rs ${fd.get("amountPaid") || 0}`]]}
        >
          {isPending ? "Saving…" : "Register Member"}
        </ConfirmSubmit>
      </div>
    </form>
  );
}

"use client";

import { useState } from "react";
import { editMembershipPlan, toggleMembershipPlan } from "@/backend/actions/settings";
import { ToggleLeft, ToggleRight, Edit2, Save, X } from "lucide-react";

type Plan = {
  id: string;
  name: string;
  durationMonths: number | null;
  durationDays?: number | null;
  durationUnit?: string;
  fee: number;
  isActive: boolean;
};

export default function EditablePlanRow({ plan }: { plan: Plan }) {
  const [isEditing, setIsEditing] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDayPlan = plan.durationUnit === "DAYS" || (!plan.durationMonths && Boolean(plan.durationDays));
  const [unit, setUnit] = useState(isDayPlan ? "DAYS" : "MONTHS");

  const durationDisplay = isDayPlan ? `${plan.durationDays} days` : `${plan.durationMonths} months`;

  if (!isEditing) {
    return (
      <tr className={!plan.isActive ? "bg-muted/30 opacity-75" : ""}>
        <td className="px-4 py-3 font-medium">{plan.name}</td>
        <td className="px-4 py-3">{durationDisplay}</td>
        <td className="px-4 py-3">₹{plan.fee}</td>
        <td className="px-4 py-3">
          <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${plan.isActive ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
            {plan.isActive ? 'Active' : 'Disabled'}
          </span>
        </td>
        <td className="px-4 py-3 text-right space-x-2">
          <button 
            type="button" 
            onClick={() => setIsEditing(true)} 
            aria-label={`Edit ${plan.name} plan`}
            title="Edit plan"
            className="inline-flex items-center text-muted-foreground hover:text-brand-500"
          >
            <Edit2 className="h-4 w-4" />
          </button>
          <form action={toggleMembershipPlan.bind(null, plan.id, !plan.isActive)} className="inline-block">
            <button type="submit" aria-label={`${plan.isActive ? "Disable" : "Enable"} ${plan.name} plan`} title={plan.isActive ? "Disable plan" : "Enable plan"} className="text-muted-foreground hover:text-brand-500 ml-2 align-middle">
              {plan.isActive ? <ToggleRight className="h-6 w-6 text-brand-500" /> : <ToggleLeft className="h-6 w-6" />}
            </button>
          </form>
        </td>
      </tr>
    );
  }

  const handleEdit = async () => {
    setIsPending(true);
  };

  const initialDuration = isDayPlan ? plan.durationDays || 7 : plan.durationMonths || 1;

  return (
    <tr className="bg-muted/10 border-l-2 border-l-brand-500">
      <td colSpan={5} className="p-0">
        <form action={async (fd) => { const res = await editMembershipPlan(fd); setIsPending(false); if (res.ok) { setError(null); setIsEditing(false); } else setError(res.error ?? "Could not save the plan."); }} onSubmit={handleEdit} className="flex flex-wrap items-center w-full px-4 py-2 gap-3">
          <input type="hidden" name="id" value={plan.id} />
          
          <div className="flex-1 min-w-[140px]">
            <input 
              name="name" 
              defaultValue={plan.name} 
              required 
              className="w-full h-8 px-2 rounded-md border border-input bg-background text-sm" 
            />
          </div>
          
          <div className="w-24">
            <select
              name="durationUnit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full h-8 px-1.5 rounded-md border border-input bg-background text-xs"
            >
              <option value="MONTHS">Months</option>
              <option value="DAYS">Days</option>
            </select>
          </div>

          <div className="w-20">
            <input 
              type="number" 
              name="duration" 
              defaultValue={initialDuration} 
              required min="1" 
              className="w-full h-8 px-2 rounded-md border border-input bg-background text-sm" 
            />
          </div>
          
          <div className="w-24">
            <input 
              type="number" 
              name="fee" 
              defaultValue={plan.fee} 
              required min="0" step="0.01" 
              className="w-full h-8 px-2 rounded-md border border-input bg-background text-sm" 
            />
          </div>
          
          <div className="text-xs text-muted-foreground pt-1">
            (Preserves history)
          </div>
          
          <div className="flex items-center gap-1">
            <button 
              type="submit" 
              disabled={isPending}
              aria-label="Save plan"
              className="p-1.5 rounded-md text-emerald-600 hover:bg-emerald-50 transition-colors"
            >
              <Save className="h-4 w-4" />
            </button>
            <button 
              type="button" 
              onClick={() => { setError(null); setIsEditing(false); }}
              aria-label="Cancel editing"
              className="p-1.5 rounded-md text-muted-foreground hover:bg-muted transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {error && <p role="alert" className="w-full text-xs text-rose-500">{error}</p>}
        </form>
      </td>
    </tr>
  );
}

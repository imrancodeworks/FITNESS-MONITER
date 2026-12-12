"use client";

import { useState, useTransition } from "react";
import { submitRateCardLead, type PlanDto } from "@/backend/actions/lead-capture";
import { Sparkles, CheckCircle2, Dumbbell, Phone, ArrowRight, ShieldCheck, Clock } from "lucide-react";

interface RateCardJoinViewProps {
  gymName: string;
  gymSlug: string;
  refPostId?: string;
  gymPhone?: string | null;
  city?: string | null;
  address?: string | null;
}

export default function RateCardJoinView({
  gymName,
  gymSlug,
  refPostId,
  gymPhone,
  city,
  address,
}: RateCardJoinViewProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<PlanDto[] | null>(null);
  const [visitorName, setVisitorName] = useState<string>("");

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const formData = new FormData(e.currentTarget);
    formData.set("gymSlug", gymSlug);
    if (refPostId) {
      formData.set("refPostId", refPostId);
    }

    startTransition(async () => {
      const res = await submitRateCardLead(null, formData);
      if (res.error) {
        setError(res.error);
      } else if (res.plans) {
        setPlans(res.plans);
        setVisitorName(res.leadName || "");
      }
    });
  };

  return (
    <div className="max-w-xl mx-auto px-4 py-8 space-y-6">
      {/* Gym Branding Header */}
      <div className="text-center space-y-2">
        <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 mb-1">
          <Dumbbell className="h-7 w-7" />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white">{gymName}</h1>
        {(city || address) && (
          <p className="text-xs text-slate-400">
            {[address, city].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>

      {!plans ? (
        /* STEP 1: Two-step lead capture gate */
        <div className="card-surface p-6 sm:p-8 space-y-6 border border-slate-800 bg-slate-900/60 rounded-2xl shadow-xl backdrop-blur-md">
          <div className="space-y-1 text-center sm:text-left">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-xs font-semibold text-cyan-300 mb-1">
              <Sparkles className="h-3.5 w-3.5" /> Instant Fee Card
            </div>
            <h2 className="text-xl font-bold text-slate-100">Unlock Membership Plans &amp; Rates</h2>
            <p className="text-xs text-slate-400">
              Enter your contact details to view current admission offers, daily passes, and quarterly/annual packages.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Honeypot anti-spam field: invisible to real users, bots populate it */}
            <div className="hidden" aria-hidden="true">
              <label htmlFor="website">Website</label>
              <input type="text" id="website" name="website" tabIndex={-1} autoComplete="off" />
            </div>

            <div>
              <label htmlFor="name" className="block text-xs font-medium text-slate-300 mb-1">
                Your Full Name <span className="text-rose-400">*</span>
              </label>
              <input
                id="name"
                name="name"
                type="text"
                required
                placeholder="e.g. Ramesh Kumar"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="phone" className="block text-xs font-medium text-slate-300 mb-1">
                Mobile Number (WhatsApp) <span className="text-rose-400">*</span>
              </label>
              <input
                id="phone"
                name="phone"
                type="tel"
                required
                placeholder="e.g. 98765 43210"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="fitnessGoal" className="block text-xs font-medium text-slate-300 mb-1">
                Your Primary Fitness Goal
              </label>
              <select
                id="fitnessGoal"
                name="fitnessGoal"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-4 py-2.5 text-sm text-slate-200 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 focus:outline-none"
              >
                <option value="Weight Loss">Weight Loss / Fat Burn</option>
                <option value="Muscle Building">Muscle Building / Hypertrophy</option>
                <option value="General Fitness">General Fitness &amp; Stamina</option>
                <option value="Athletic Strength">Athletic Strength &amp; Conditioning</option>
                <option value="Short-term Workout">Short-Term Workout / Day Pass</option>
              </select>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isPending}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold py-3 text-sm transition-colors shadow-lg shadow-cyan-500/20 disabled:opacity-50"
            >
              {isPending ? "Unlocking Rates..." : "View Membership Rates"} <ArrowRight className="h-4 w-4" />
            </button>

            <p className="text-[11px] text-center text-slate-500 flex items-center justify-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> No spam. Direct access to membership prices.
            </p>
          </form>
        </div>
      ) : (
        /* STEP 2: Unlocked Rate Card */
        <div className="space-y-6">
          <div className="card-surface p-5 border border-emerald-500/30 bg-emerald-950/20 rounded-2xl flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                Welcome {visitorName}! Rate Card Unlocked
              </h3>
              <p className="text-xs text-slate-300">
                Here are our active plans for {gymName}. Walk in today or message us to get started!
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {plans.map((p) => {
              const isDayPass = p.durationUnit === "DAYS" || (!p.durationMonths && Boolean(p.durationDays));
              const durationLabel = isDayPass
                ? `${p.durationDays} Days Pass`
                : `${p.durationMonths} ${p.durationMonths === 1 ? "Month" : "Months"}`;

              return (
                <div
                  key={p.id}
                  className="card-surface p-5 rounded-2xl border border-slate-800 bg-slate-900/80 hover:border-cyan-500/40 transition-colors flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
                        {isDayPass ? "Day Pass" : "Membership"}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 font-mono">
                        <Clock className="h-3 w-3" /> {durationLabel}
                      </span>
                    </div>
                    <h4 className="text-lg font-bold text-white mb-2">{p.name}</h4>
                  </div>
                  <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-baseline justify-between">
                    <div>
                      <span className="text-2xl font-black text-slate-100">₹{p.fee.toLocaleString("en-IN")}</span>
                    </div>
                    <span className="text-xs text-slate-500">Standard rate</span>
                  </div>
                </div>
              );
            })}
          </div>

          {gymPhone && (
            <div className="text-center pt-2">
              <a
                href={`https://wa.me/91${gymPhone.replace(/\D/g, "").slice(-10)}?text=${encodeURIComponent(
                  `Hi ${gymName}, I'm ${visitorName}. I saw your rate card and would like to visit for a trial!`
                )}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold px-6 py-3 text-sm shadow-md transition-colors"
              >
                <Phone className="h-4 w-4" /> Message Desk on WhatsApp
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { Download, Printer } from "lucide-react";

export default function PayrollControls({ months, current }: { months: { key: string; label: string }[]; current: string }) {
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <label className="sr-only" htmlFor="payroll-month">
        Month
      </label>
      <select
        id="payroll-month"
        value={current}
        onChange={(e) => router.push(`/reports/trainers?month=${e.target.value}`)}
        className="h-10 rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none"
      >
        {months.map((m) => (
          <option key={m.key} value={m.key}>
            {m.label}
          </option>
        ))}
      </select>
      <a
        href={`/api/reports/trainers?month=${current}`}
        className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-500 px-4 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
      >
        <Download className="h-4 w-4" aria-hidden="true" /> Export salary sheet
      </a>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700 px-4 text-sm font-medium text-slate-200 hover:bg-slate-800"
      >
        <Printer className="h-4 w-4" aria-hidden="true" /> Print
      </button>
    </div>
  );
}

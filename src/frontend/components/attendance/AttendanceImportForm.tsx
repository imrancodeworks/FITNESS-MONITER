"use client";

import { useState, useTransition } from "react";
import { importAttendanceAction, type AttendanceImportActionState } from "@/backend/actions/attendance-import";
import { UploadCloud, CheckCircle2, AlertTriangle, FileSpreadsheet, Download, RefreshCw } from "lucide-react";
import Link from "next/link";

export default function AttendanceImportForm() {
  const [isPending, startTransition] = useTransition();
  const [state, setState] = useState<AttendanceImportActionState | null>(null);
  const [preset, setPreset] = useState("auto");
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setState(null);

    const formData = new FormData(e.currentTarget);
    formData.set("preset", preset);

    startTransition(async () => {
      const res = await importAttendanceAction(null, formData);
      setState(res);
    });
  };

  const downloadSampleCsv = (type: "essl" | "zkteco" | "generic") => {
    let content = "";
    if (type === "essl") {
      content = "User ID,Date/Time,Status\n101,2026-11-29 06:30:00,Check In\n101,2026-11-29 08:00:00,Check Out\n102,2026-11-29 07:15:00,Check In\n";
    } else if (type === "zkteco") {
      content = "AC-No.,Time,State\n101,2026-11-29 06:30:00,1\n101,2026-11-29 08:00:00,2\n102,2026-11-29 07:15:00,1\n";
    } else {
      content = "Member ID,Date,Time,Direction\nMEM-001,2026-11-29,06:30:00,IN\nMEM-001,2026-11-29,08:00:00,OUT\n9876543210,2026-11-29,07:15:00,IN\n";
    }

    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `attendance_template_${type}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="card-surface p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label htmlFor="preset-select" className="block text-sm font-medium text-slate-200">
              Machine Preset / Column Format
            </label>
            <select
              id="preset-select"
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="mt-1.5 block w-full rounded-lg border border-slate-800 bg-slate-900 px-3.5 py-2 text-sm text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="auto">Auto-Detect Header Format (Recommended)</option>
              <option value="essl">eSSL Format (User ID / Enroll ID, Date/Time, Status)</option>
              <option value="zkteco">ZKTeco Format (AC-No., Time, State)</option>
              <option value="generic">Generic Format (Member ID / Phone, Date, Time, Direction)</option>
            </select>
            <p className="mt-1.5 text-xs text-slate-500">
              Members are matched by Biometric ID, Member ID, or Phone Number automatically.
            </p>
          </div>

          <div>
            <span className="block text-sm font-medium text-slate-200">Download Template</span>
            <div className="mt-1.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadSampleCsv("essl")}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" /> eSSL Sample
              </button>
              <button
                type="button"
                onClick={() => downloadSampleCsv("zkteco")}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" /> ZKTeco Sample
              </button>
              <button
                type="button"
                onClick={() => downloadSampleCsv("generic")}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" /> Generic Sample
              </button>
            </div>
          </div>
        </div>

        {/* File Drop / Select Area */}
        <div className="border-2 border-dashed border-slate-800 rounded-xl p-8 text-center hover:border-cyan-500/50 transition-colors">
          <UploadCloud className="mx-auto h-12 w-12 text-slate-500" />
          <div className="mt-4 flex flex-col items-center justify-center text-sm text-slate-400">
            <label
              htmlFor="file-upload"
              className="cursor-pointer font-semibold text-cyan-400 hover:text-cyan-300"
            >
              <span>Choose a CSV or Excel file</span>
              <input
                id="file-upload"
                name="file"
                type="file"
                accept=".csv, .xlsx, .xls"
                required
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  setSelectedFileName(file ? `${file.name} (${(file.size / 1024).toFixed(1)} KB)` : null);
                }}
              />
            </label>
            <p className="mt-1 text-xs text-slate-500">Max size 2 MB · Up to 5,000 punch rows</p>
            {selectedFileName && (
              <div className="mt-3 inline-flex items-center gap-2 rounded-md bg-cyan-950/40 border border-cyan-800/40 px-3 py-1 text-xs font-medium text-cyan-300">
                <FileSpreadsheet className="h-4 w-4" />
                {selectedFileName}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <Link prefetch={false}
            href="/attendance"
            className="text-sm font-medium text-slate-400 hover:text-slate-200"
          >
            ← Back to Attendance
          </Link>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-5 py-2 text-sm font-semibold text-slate-950 shadow-sm hover:bg-cyan-400 disabled:opacity-50"
          >
            {isPending ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                Importing punches...
              </>
            ) : (
              "Upload and Process"
            )}
          </button>
        </div>
      </form>

      {/* Error Display */}
      {state?.error && (
        <div className="card-surface p-4 border border-rose-500/40 bg-rose-500/10 text-rose-300 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-rose-400 mt-0.5" />
          <div className="text-sm">
            <h4 className="font-semibold">Import Error</h4>
            <p className="mt-1 text-rose-300/90">{state.error}</p>
          </div>
        </div>
      )}

      {/* Success / Result Summary */}
      {state?.success && state.result && (
        <div className="card-surface p-6 border border-emerald-500/30 bg-slate-900/60 space-y-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-emerald-500/15 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-slate-100">Attendance Import Complete</h3>
              <p className="text-xs text-slate-400">
                {state.result.totalRows} punches processed transactionally.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3">
              <span className="text-xs text-slate-500">New Check-Ins</span>
              <p className="text-xl font-bold text-emerald-400">{state.result.importedCount}</p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3">
              <span className="text-xs text-slate-500">Updated Check-Outs</span>
              <p className="text-xl font-bold text-cyan-400">{state.result.updatedCheckoutCount}</p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3">
              <span className="text-xs text-slate-500">Duplicates Skipped</span>
              <p className="text-xl font-bold text-slate-400">{state.result.skippedDuplicateCount}</p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3">
              <span className="text-xs text-slate-500">Unmatched / Errors</span>
              <p className="text-xl font-bold text-amber-400">{state.result.unmatchedCount}</p>
            </div>
          </div>

          {state.result.errors.length > 0 && (
            <div className="mt-4 border-t border-slate-800 pt-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Unmatched Identifiers ({state.result.errors.length})
              </h4>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs space-y-1 font-mono text-slate-400">
                {state.result.errors.slice(0, 50).map((err, idx) => (
                  <div key={idx} className="flex justify-between">
                    <span>Row {err.row}: {err.identifier || "Empty"}</span>
                    <span className="text-rose-400">{err.error}</span>
                  </div>
                ))}
                {state.result.errors.length > 50 && (
                  <div className="text-slate-500 italic pt-1">
                    ...and {state.result.errors.length - 50} more.
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="pt-2 flex justify-end gap-3">
            <Link prefetch={false}
              href="/attendance"
              className="inline-flex items-center rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
            >
              View Updated Attendance Traffic →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

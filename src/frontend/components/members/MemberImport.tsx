"use client";
import { useState } from "react";

type Row = { row: number; phone: string; name: string; status: "valid" | "duplicate" | "error"; message: string };
type Preview = { rows: Row[]; validCount: number; duplicateCount: number; errorCount: number };

async function send(file: File, action: "preview" | "commit") {
  const form = new FormData(); form.set("file", file); form.set("action", action);
  const response = await fetch("/api/members/import", { method: "POST", body: form });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Import request failed.");
  return body;
}

export default function MemberImport() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function doPreview() {
    if (!file) return;
    setBusy(true); setMessage("");
    try { setPreview(await send(file, "preview")); } catch (err) { setMessage(err instanceof Error ? err.message : "Could not preview file."); }
    finally { setBusy(false); }
  }
  async function doCommit() {
    if (!file || !preview || preview.errorCount) return;
    setBusy(true); setMessage("");
    try { const result = await send(file, "commit"); setMessage(`Imported ${result.members} members, ${result.memberships} memberships, and ${result.payments} opening payments. ${result.duplicates} concurrent duplicate rows were skipped.`); setPreview(null); setFile(null); }
    catch (err) { setMessage(err instanceof Error ? err.message : "Import failed."); }
    finally { setBusy(false); }
  }
  return <section className="space-y-5 rounded-xl border border-border bg-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">CSV or Excel workbook · up to 2 MB · up to 2,000 rows</p><a className="rounded-md border border-border px-3 py-2 text-sm" href="/api/members/import">Download CSV template</a></div>
    <div className="flex flex-wrap items-center gap-3"><input type="file" accept=".csv,.xlsx" className="max-w-full text-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); }} /><button disabled={!file || busy} onClick={doPreview} className="rounded-md bg-brand-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? "Working…" : "Preview and validate"}</button></div>
    {message && <p role="status" className="rounded-md bg-muted p-3 text-sm">{message}</p>}
    {preview && <><div className="flex flex-wrap gap-4 text-sm"><span className="text-emerald-700">{preview.validCount} valid</span><span className="text-amber-700">{preview.duplicateCount} duplicates (will skip)</span><span className="text-red-700">{preview.errorCount} errors</span></div>
      <div className="max-h-[60vh] overflow-auto rounded-lg border border-border"><table className="w-full min-w-[760px] text-left text-sm"><thead className="sticky top-0 bg-muted"><tr><th className="p-2">Row</th><th className="p-2">Name</th><th className="p-2">Phone</th><th className="p-2">Status</th><th className="p-2">Validation</th></tr></thead><tbody>{preview.rows.map((r) => <tr key={r.row} className={r.status === "error" ? "bg-red-50" : r.status === "duplicate" ? "bg-amber-50" : "bg-emerald-50/50"}><td className="p-2">{r.row}</td><td className="p-2">{r.name}</td><td className="p-2">{r.phone}</td><td className="p-2 capitalize">{r.status}</td><td className="p-2">{r.message}</td></tr>)}</tbody></table></div>
      <button disabled={busy || preview.errorCount > 0 || preview.validCount === 0} onClick={doCommit} className="rounded-md bg-brand-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? "Importing…" : `Import ${preview.validCount} valid rows`}</button>
    </>}
  </section>;
}

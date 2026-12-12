import { publicErrorMessage } from "@/backend/safe-error";
import { NextRequest, NextResponse } from "next/server";
import { staffForRoute } from "@/backend/auth-guard";
import { importMembers, memberImportTemplateCsv, previewMemberImport, MEMBER_IMPORT_MAX_BYTES } from "@/backend/member-import";
import { log } from "@/backend/logger";
import { QuotaExceededError } from "@/backend/entitlements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await staffForRoute("finance.view");
  if (!auth.ok) return auth.response;
  return new NextResponse(memberImportTemplateCsv(), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=member-import-template.csv", "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  const auth = await staffForRoute("finance.view");
  if (!auth.ok) return auth.response;
  try {
    const rawLength = request.headers.get("content-length");
    const contentLength = rawLength && /^\d+$/.test(rawLength) ? Number(rawLength) : Number.NaN;
    // Require a declared body length so chunked uploads cannot bypass the
    // request-level bound while formData() buffers the multipart payload.
    if (!Number.isSafeInteger(contentLength) || contentLength < 1 || contentLength > MEMBER_IMPORT_MAX_BYTES + 128 * 1024) {
      return NextResponse.json({ error: "Upload request must have a valid content length within the 2 MB file limit." }, { status: 413 });
    }
    const form = await request.formData();
    const file = form.get("file");
    const action = form.get("action");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a CSV or XLSX file." }, { status: 400 });
    if (file.size > MEMBER_IMPORT_MAX_BYTES) return NextResponse.json({ error: "File exceeds the 2 MB upload limit." }, { status: 413 });
    const buffer = Buffer.from(await file.arrayBuffer());
    const preview = await previewMemberImport(auth.ctx.activeGymId, buffer, file.name);
    if (action === "preview") {
      return NextResponse.json({ rows: preview.rows, validCount: preview.validCount, duplicateCount: preview.duplicateCount, errorCount: preview.errorCount }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (action !== "commit") return NextResponse.json({ error: "Unknown import action." }, { status: 400 });
    if (preview.errorCount) return NextResponse.json({ error: "Resolve all validation errors before importing.", rows: preview.rows, validCount: preview.validCount, duplicateCount: preview.duplicateCount, errorCount: preview.errorCount }, { status: 422 });
    const result = await importMembers(auth.ctx.activeGymId, { userId: auth.ctx.userId, role: auth.ctx.role }, preview.valid);
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof QuotaExceededError) return NextResponse.json({ error: error.message, code: "ACTIVE_MEMBER_QUOTA_EXCEEDED" }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
    log.warn("api.members.import", "Import request rejected", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: publicErrorMessage(error, "Could not process this file.").slice(0, 240) }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }
}

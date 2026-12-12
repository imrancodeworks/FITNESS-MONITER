import { NextResponse } from "next/server";
import { staffForRoute } from "@/backend/auth-guard";
import { prisma } from "@/backend/prisma";
import { currentCompany, runInCompany } from "@/backend/tenancy/context";
import { getMemberExportBatch, memberExportLine, MEMBER_EXPORT_MAX_ROWS, recordMemberExportAudit } from "@/backend/member-export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const encoder = new TextEncoder();

export async function GET() {
  const auth = await staffForRoute("finance.view");
  if (!auth.ok) return auth.response;
  const gymId = auth.ctx.activeGymId;
  await recordMemberExportAudit(prisma, gymId, { userId: auth.ctx.userId, role: auth.ctx.role });
  const today = new Date();
  // The file is produced after this handler returns, so remember which company it belongs to now.
  const company = await currentCompany();
  let lastId: string | undefined;
  let emitted = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(encoder.encode("Member ID,Full Name,Phone,Active Expiry Date,Balance Due\r\n")); },
    async pull(controller) {
      try {
        if (emitted >= MEMBER_EXPORT_MAX_ROWS) { controller.close(); return; }
        const members = await runInCompany(company, () => getMemberExportBatch(gymId, lastId, today, prisma, MEMBER_EXPORT_MAX_ROWS - emitted));
        if (members.length === 0) { controller.close(); return; }
        lastId = members[members.length - 1].id;
        emitted += members.length;
        const lines = members.map(memberExportLine).join("\r\n") + "\r\n";
        controller.enqueue(encoder.encode(lines));
      } catch (err) { controller.error(err); }
    },
  });
  return new NextResponse(body, { headers: {
    "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=members-export.csv",
    "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff",
  } });
}

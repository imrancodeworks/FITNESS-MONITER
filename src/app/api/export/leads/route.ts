import { NextResponse } from "next/server";
import { z } from "zod";
import { staffForRoute } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { guardFeatureForApi } from "@/backend/feature-flags";
import { shouldMaskPhones } from "@/backend/phone-mask";
import { prisma } from "@/backend/prisma";
import { writeAudit } from "@/backend/audit";
import { getLeadExportRows, leadsPdf, leadsWorkbook, LEAD_EXPORT_MAX_ROWS } from "@/backend/lead-export";
import { formatIst } from "@/shared/ist-date";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.strictObject({ format: z.enum(["xlsx", "pdf"]) });
const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pdf: "application/pdf" };

export async function GET(request: Request) {
  const auth = await staffForRoute("finance.view");
  if (!auth.ok) return auth.response;
  const gym = await getCurrentGym();
  const disabled = await guardFeatureForApi(gym.id, "leads_board");
  if (disabled) return disabled;
  const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Choose xlsx or pdf." }, { status: 400 });
  const { format } = parsed.data;
  const rows = await getLeadExportRows(gym.id, await shouldMaskPhones(gym.id, auth.ctx));
  await writeAudit(prisma, { gymId: gym.id, action: "LEADS_EXPORTED", actor: { userId: auth.ctx.userId, role: auth.ctx.role }, entity: "Lead", details: { format, rows: rows.length, rowLimit: LEAD_EXPORT_MAX_ROWS } });
  const file = format === "xlsx" ? await leadsWorkbook(rows) : await leadsPdf(rows, gym.name);
  return new NextResponse(file, { headers: {
    "Content-Type": TYPES[format], "Content-Disposition": `attachment; filename=leads-${formatIst(new Date(), "yyyy-MM-dd")}.${format}`,
    "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff",
  } });
}

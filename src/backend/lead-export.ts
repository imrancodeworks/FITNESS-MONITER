import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { prisma } from "@/backend/prisma";
import { formatMemberPhone } from "@/backend/phone-mask";
import { LEAD_SOURCE_LABELS, LEAD_STATUS_LABELS } from "@/shared/crm";
import { formatIst } from "@/shared/ist-date";

export const LEAD_EXPORT_MAX_ROWS = 20_000;

/** Excel columns. `pdf` is the column's width on the A4 landscape sheet; columns without it are Excel only. */
const COLUMNS = [
  { key: "name", header: "Name", width: 26, pdf: 140 },
  { key: "phone", header: "Phone", width: 18, pdf: 90 },
  { key: "email", header: "Email", width: 28 },
  { key: "source", header: "Source", width: 18, pdf: 85 },
  { key: "stage", header: "Stage", width: 18, pdf: 85 },
  { key: "goal", header: "Fitness goal", width: 18, pdf: 90 },
  { key: "budget", header: "Monthly budget (INR)", width: 20 },
  { key: "trainer", header: "Trainer", width: 20, pdf: 90 },
  { key: "trial", header: "Trial date", width: 14, pdf: 66 },
  { key: "followUp", header: "Follow-up date", width: 16 },
  { key: "lastContacted", header: "Last contacted", width: 16 },
  { key: "lostReason", header: "Lost reason", width: 20 },
  { key: "notes", header: "Notes", width: 40 },
  { key: "added", header: "Added on", width: 14, pdf: 66 },
] as const;

type LeadRow = Record<(typeof COLUMNS)[number]["key"], string | number>;

const day = (date: Date | null) => (date ? formatIst(date, "yyyy-MM-dd") : "");

/** Every lead of one gym, newest first, including old won and lost ones. */
export async function getLeadExportRows(gymId: string, maskPhones: boolean): Promise<LeadRow[]> {
  const leads = await prisma.lead.findMany({
    where: { gymId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: LEAD_EXPORT_MAX_ROWS,
    include: { assignedTrainer: { select: { name: true } } },
  });
  return leads.map((lead) => ({
    name: lead.name,
    phone: formatMemberPhone(lead.phone, maskPhones),
    email: lead.email ?? "",
    source: LEAD_SOURCE_LABELS[lead.source],
    stage: LEAD_STATUS_LABELS[lead.status],
    goal: lead.fitnessGoal ?? "",
    budget: lead.budget ?? "",
    trainer: lead.assignedTrainer?.name ?? "",
    trial: day(lead.trialDate),
    followUp: day(lead.followUpDueDate),
    lastContacted: day(lead.lastContactedAt),
    lostReason: lead.lostReason ?? "",
    notes: lead.notes ?? "",
    added: day(lead.createdAt),
  }));
}

/** Text cells are stored as strings, so a lead's name can never run as a formula. */
export async function leadsWorkbook(rows: LeadRow[]): Promise<Uint8Array<ArrayBuffer>> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Leads", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = COLUMNS.map(({ key, header, width }) => ({ key, header, width }));
  sheet.addRows(rows);
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length } };
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

/** The built-in PDF fonts only cover Latin text; other characters print as "?" (the Excel file keeps them). */
function fit(text: string, font: PDFFont, size: number, width: number): string {
  let out = text.replace(/\s+/g, " ").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
  if (font.widthOfTextAtSize(out, size) <= width) return out;
  while (out && font.widthOfTextAtSize(`${out}...`, size) > width) out = out.slice(0, -1);
  return `${out}...`;
}

export async function leadsPdf(rows: LeadRow[], gymName: string): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const columns = COLUMNS.flatMap((column) => ("pdf" in column ? [column] : []));
  const [pageWidth, pageHeight, margin, rowHeight, size] = [842, 595, 36, 17, 8];
  const perPage = Math.floor((pageHeight - margin * 2 - 50) / rowHeight);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const today = formatIst(new Date(), "yyyy-MM-dd");

  for (let n = 0; n < pages; n++) {
    const page = pdf.addPage([pageWidth, pageHeight]);
    const draw = (text: string, x: number, y: number, width: number, face = font, textSize = size) =>
      page.drawText(fit(text, face, textSize, width), { x, y, size: textSize, font: face, color: rgb(0.1, 0.12, 0.15) });
    let y = pageHeight - margin - 14;
    draw(`${gymName} - Leads`, margin, y, 500, bold, 14);
    draw(`${rows.length} leads · ${today} · page ${n + 1} of ${pages}`, pageWidth - margin - 200, y, 200);
    y -= 28;
    const line = (values: string[], face: PDFFont) => {
      let x = margin;
      columns.forEach((column, i) => { draw(values[i], x, y, column.pdf - 6, face); x += column.pdf; });
      page.drawLine({ start: { x: margin, y: y - 5 }, end: { x: pageWidth - margin, y: y - 5 }, thickness: 0.4, color: rgb(0.75, 0.77, 0.8) });
      y -= rowHeight;
    };
    line(columns.map((column) => column.header), bold);
    for (const row of rows.slice(n * perPage, (n + 1) * perPage)) line(columns.map((column) => String(row[column.key])), font);
  }
  return new Uint8Array(await pdf.save());
}

"use server";

import { requireCapability } from "@/lib/auth-guard";
import { parseAttendanceFile, importAttendancePunches, type ImportPreset, type AttendanceImportResult } from "@/lib/attendance-import";
import { revalidatePath } from "next/cache";

export interface AttendanceImportActionState {
  success?: boolean;
  error?: string;
  result?: AttendanceImportResult;
}

export async function importAttendanceAction(
  prevState: AttendanceImportActionState | null,
  formData: FormData
): Promise<AttendanceImportActionState> {
  try {
    const ctx = await requireCapability("desk.operate");
    const file = formData.get("file") as File | null;
    const preset = (formData.get("preset") as ImportPreset) || "auto";

    if (!file || !(file instanceof File) || file.size === 0) {
      return { error: "Please select a valid CSV or Excel file to upload." };
    }

    const filename = file.name;
    const lower = filename.toLowerCase();
    if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx") && !lower.endsWith(".xls")) {
      return { error: "Unsupported file format. Please upload a .csv or .xlsx file." };
    }

    if (file.size > 2 * 1024 * 1024) {
      return { error: "File exceeds maximum size of 2 MB." };
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const punches = await parseAttendanceFile(buffer, filename, preset);
    if (punches.length === 0) {
      return { error: "No valid punch rows found in the uploaded file." };
    }

    const importResult = await importAttendancePunches(
      ctx.activeGymId,
      ctx.userId,
      ctx.role,
      punches,
      filename
    );

    revalidatePath("/attendance");
    revalidatePath("/attendance/import");

    return {
      success: true,
      result: importResult,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Failed to import attendance data.",
    };
  }
}

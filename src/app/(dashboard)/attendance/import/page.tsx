import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import AttendanceImportForm from "@/frontend/components/attendance/AttendanceImportForm";
import Link from "next/link";
import { UploadCloud, ChevronRight } from "lucide-react";

export const metadata = {
  title: "Bulk Biometric Attendance Import | Fitness CRM",
  description: "Import attendance logs from eSSL, ZKTeco, and generic CSV/Excel spreadsheets.",
};

export default async function AttendanceImportPage() {
  await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Breadcrumbs */}
      <nav className="flex items-center gap-1.5 text-xs text-slate-400">
        <Link prefetch={false} href="/attendance" className="hover:text-slate-200">
          Attendance
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-slate-200 font-medium">Bulk Biometric Import</span>
      </nav>

      {/* Header */}
      <div>
        <div className="flex items-center gap-2">
          <UploadCloud className="h-6 w-6 text-cyan-400" />
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl text-slate-100">
            Biometric Punch Machine Bulk Import
          </h1>
        </div>
        <p className="mt-1.5 text-sm text-slate-400">
          Upload offline punch logs from eSSL, ZKTeco, or USB thumb drives for {gym.name}. Punches are automatically paired (IN/OUT) and matched to members.
        </p>
      </div>

      {/* Form Component */}
      <AttendanceImportForm />
    </div>
  );
}

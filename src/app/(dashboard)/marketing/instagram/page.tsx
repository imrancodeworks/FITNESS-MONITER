import { connection } from "next/server";
import { Camera, Users, CheckCircle2, DollarSign } from "lucide-react";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { requireFeatureForPage } from "@/backend/feature-flags";
import { can } from "@/shared/permissions";
import { getInstagramPostsRoi } from "@/backend/instagram";
import InstagramRoiView from "@/frontend/components/marketing/InstagramRoiView";
import { formatINR } from "@/shared/payments";

interface PageProps {
  searchParams: Promise<{
    page?: string;
  }>;
}

export default async function InstagramRoiPage({ searchParams }: PageProps) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  await requireFeatureForPage(gym.id, "instagram_roi");

  const sp = await searchParams;
  const page = Math.max(1, parseInt(sp.page || "1", 10) || 1);
  const pageSize = 50;

  const canViewFinance = can(ctx, "finance.view");
  const { rows, totalCount } = await getInstagramPostsRoi(gym.id, page, pageSize);

  // Compute summary stats (only aggregate revenue if authorized)
  const totalLeads = rows.reduce((s, r) => s + r.leadsCount, 0);
  const totalConverted = rows.reduce((s, r) => s + r.convertedCount, 0);
  const totalRevenue = canViewFinance ? rows.reduce((s, r) => s + (r.totalRevenue ?? 0), 0) : 0;

  // Strict server-side stripping: never ship real revenue numbers in RSC payload to Front Desk/Trainers
  const sanitizedRows = rows.map((r) => ({
    ...r,
    totalRevenue: canViewFinance ? r.totalRevenue : null,
  }));

  const stats = [
    { label: "Tracked Posts / Reels", value: totalCount, icon: Camera, tone: "text-pink-400" },
    { label: "Attributed Leads", value: totalLeads, icon: Users, tone: "text-cyan-400" },
    { label: "Converted Members", value: totalConverted, icon: CheckCircle2, tone: "text-emerald-400" },
    {
      label: "Attributed Revenue",
      value: canViewFinance ? formatINR(totalRevenue) : "₹ •••••",
      icon: DollarSign,
      tone: "text-amber-400",
    },
  ];

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      {/* Stat Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="card-surface p-4 rounded-xl border border-slate-800 bg-slate-900/60">
            <div className="flex items-center justify-between">
              <p className="text-[11px] tracking-wider text-slate-500 uppercase">{s.label}</p>
              <s.icon className={`h-4 w-4 ${s.tone}`} aria-hidden="true" />
            </div>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular">{s.value}</p>
          </div>
        ))}
      </div>

      <InstagramRoiView
        posts={sanitizedRows}
        gymSlug={gym.slug || gym.id}
        canViewFinance={canViewFinance}
        totalCount={totalCount}
        page={page}
        pageSize={pageSize}
      />
    </div>
  );
}

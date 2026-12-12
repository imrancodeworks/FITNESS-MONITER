import { connection } from "next/server";
import Link from "next/link";
import { 
  Users, 
  Calendar, 
  AlertTriangle, 
  Clock, 
  ChevronLeft, 
  ChevronRight, 
  Activity, 
  RotateCcw,
  Sparkles,
  Settings as SettingsIcon,
  CheckCircle2,
  Star
} from "lucide-react";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { isFeatureEnabled, requireFeatureForPage } from "@/backend/feature-flags";
import { getGymSetting } from "@/backend/gym-settings";
import { 
  getAbsentActiveMembers, 
  getDormantMembers, 
  getRetentionTemplates,
  getReadyForGoogleReviewMembers,
  buildWhatsAppLink,
  type DormantBucket
} from "@/backend/retention";
import { formatIst } from "@/shared/ist-date";
import RetentionRowActions from "@/frontend/components/retention/RetentionRowActions";
import GoogleReviewTable from "@/frontend/components/retention/GoogleReviewTable";
import { shouldMaskPhones, formatMemberPhone } from "@/backend/phone-mask";

interface PageProps {
  searchParams: Promise<{
    tab?: string;
    bucket?: string;
    page?: string;
  }>;
}

export default async function RetentionPage({ searchParams }: PageProps) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  await requireFeatureForPage(gym.id, "retention_radar");
  const sp = await searchParams;
  const referralEnabled = await isFeatureEnabled(gym.id, "referral_program");
  const reviewsEnabled = sp.tab === "reviews" && referralEnabled;
  const tab = sp.tab === "winback" ? "winback" : reviewsEnabled ? "reviews" : "absent";
  const bucket: DormantBucket = (
    sp.bucket === "60" || sp.bucket === "90" || sp.bucket === "all" ? sp.bucket : "30"
  );
  const page = Math.max(1, parseInt(sp.page || "1", 10) || 1);
  const pageSize = 25;

  const routeDataPromise = tab === "absent"
    ? getAbsentActiveMembers(gym.id, { page, pageSize })
    : tab === "winback"
      ? getDormantMembers(gym.id, { bucket, page, pageSize })
      : getReadyForGoogleReviewMembers(gym.id, page, pageSize);
  const [isMasked, templates, googleReviewUrl, routeData] = await Promise.all([
    shouldMaskPhones(gym.id, ctx),
    getRetentionTemplates(gym.id),
    getGymSetting(gym.id, "googleReviewUrl"),
    routeDataPromise,
  ]);
  const absentData = tab === "absent" ? routeData as Awaited<ReturnType<typeof getAbsentActiveMembers>> : null;
  const winbackData = tab === "winback" ? routeData as Awaited<ReturnType<typeof getDormantMembers>> : null;
  const reviewsData = tab === "reviews" ? routeData as Awaited<ReturnType<typeof getReadyForGoogleReviewMembers>> : null;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
            <Activity className="h-7 w-7 text-brand-500" />
            Retention & Revenue-Leak Hub
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Prevent member drop-offs with early attendance radar and re-engage lapsed members via 1-click WhatsApp outreach.
          </p>
        </div>

        <Link prefetch={false}
          href="/settings"
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors self-start sm:self-auto"
        >
          <SettingsIcon className="h-3.5 w-3.5 text-muted-foreground" />
          Customize WhatsApp Templates
        </Link>
      </div>

      {/* Main Tabs: 3-Day Absence Radar vs Win-Back Queue */}
      <div className="flex items-center gap-2 border-b border-border pb-px">
        <Link prefetch={false}
          href="/retention?tab=absent"
          className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${
            tab === "absent"
              ? "border-brand-500 text-brand-500"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Clock className="h-4 w-4" />
          <span>3-Day Absence Radar</span>
          {absentData && (
            <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-400 font-bold border border-amber-500/20">
              {absentData.totalCount}
            </span>
          )}
        </Link>

        <Link prefetch={false}
          href="/retention?tab=winback&bucket=30"
          className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${
            tab === "winback"
              ? "border-brand-500 text-brand-500"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <RotateCcw className="h-4 w-4" />
          <span>Win-Back Queue</span>
          {winbackData && (
            <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-xs text-rose-400 font-bold border border-rose-500/20">
              {winbackData.totalCount}
            </span>
          )}
        </Link>

        {referralEnabled && (
          <Link prefetch={false}
            href="/retention?tab=reviews"
            className={`flex items-center gap-2 px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${
              tab === "reviews"
                ? "border-amber-500 text-amber-400"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            <Star className="h-4 w-4 text-amber-400" />
            <span>Google Review Booster</span>
            {reviewsData && (
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-400 font-bold border border-amber-500/20">
                {reviewsData.totalCount}
              </span>
            )}
          </Link>
        )}
      </div>

      {/* Win-Back Sub-Filters */}
      {tab === "winback" && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs font-medium text-muted-foreground mr-1">Lapsed Range:</span>
          {(
            [
              { id: "30", label: "Expired 30 Days (15–45d)" },
              { id: "60", label: "Expired 60 Days (46–75d)" },
              { id: "90", label: "Expired 90 Days (76–105d)" },
              { id: "all", label: "All Expired" },
            ] as const
          ).map((b) => (
            <Link prefetch={false}
              key={b.id}
              href={`/retention?tab=winback&bucket=${b.id}`}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                bucket === b.id
                  ? "bg-brand-500 text-white shadow-sm"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground border border-border"
              }`}
            >
              {b.label}
            </Link>
          ))}
        </div>
      )}

      {/* Content Section */}
      {tab === "absent" && absentData && (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Absence</th>
                    <th className="px-4 py-3">Membership Plan</th>
                    <th className="px-4 py-3">Last Check-In</th>
                    <th className="px-4 py-3">Follow-Up History</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {absentData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center">
                        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-400 mb-3">
                          <CheckCircle2 className="h-6 w-6" />
                        </div>
                        <p className="text-base font-medium text-foreground">
                          All active members have checked in recently!
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          Zero active members are absent for 3 or more days. Great engagement!
                        </p>
                      </td>
                    </tr>
                  ) : (
                    absentData.rows.map((m) => {
                      const waLinks = isMasked
                        ? { en: null, ta: null, tanglish: null }
                        : {
                            en: buildWhatsAppLink(m.phoneNumber, templates.absence_en, {
                              name: m.fullName,
                              gymName: gym.name,
                              days: m.daysAbsent,
                            }),
                            ta: buildWhatsAppLink(m.phoneNumber, templates.absence_ta, {
                              name: m.fullName,
                              gymName: gym.name,
                              days: m.daysAbsent,
                            }),
                            tanglish: buildWhatsAppLink(m.phoneNumber, templates.absence_tanglish, {
                              name: m.fullName,
                              gymName: gym.name,
                              days: m.daysAbsent,
                            }),
                          };

                      return (
                        <tr key={m.memberId} className="hover:bg-muted/30 transition-colors">
                          <td className="px-4 py-3">
                            <Link prefetch={false}
                              href={`/members/${m.memberId}`}
                              className="font-medium text-foreground hover:text-brand-500 transition-colors block"
                            >
                              {m.fullName}
                            </Link>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatMemberPhone(m.phoneNumber, isMasked)}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 font-bold text-xs px-2 py-0.5 rounded-full ${
                                m.daysAbsent >= 10
                                  ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                                  : m.daysAbsent >= 6
                                  ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                  : "bg-yellow-500/10 text-yellow-400 border border-yellow-500/20"
                              }`}
                            >
                              <AlertTriangle className="h-3 w-3" />
                              {m.daysAbsent} days absent
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <div className="font-medium text-foreground">
                              {m.planName || "Standard Membership"}
                            </div>
                            <div className="text-muted-foreground">
                              Expires {formatIst(m.endDate, "dd MMM yyyy")}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {m.lastCheckIn ? (
                              <div>
                                <span className="font-medium text-foreground">
                                  {formatIst(m.lastCheckIn, "dd MMM yyyy")}
                                </span>
                                <div className="text-muted-foreground">
                                  {formatIst(m.lastCheckIn, "hh:mm a")}
                                </div>
                              </div>
                            ) : (
                              <span className="text-muted-foreground italic">Never checked in</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {m.lastFollowedUpAt ? (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1 rounded bg-slate-800/80 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-400 border border-emerald-500/20">
                                  ✓ Contacted {formatIst(m.lastFollowedUpAt, "dd MMM")} by{" "}
                                  {m.lastFollowUpStaff || "Staff"}
                                </span>
                                {m.lastFollowUpOutcome && (
                                  <div className="text-[11px] font-medium text-slate-300">
                                    {m.lastFollowUpOutcome.replace(/_/g, " ")}
                                  </div>
                                )}
                                {m.lastFollowUpNotes && (
                                  <div
                                    className="text-[11px] text-muted-foreground truncate max-w-[200px]"
                                    title={m.lastFollowUpNotes}
                                  >
                                    &ldquo;{m.lastFollowUpNotes}&rdquo;
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground italic">
                                No follow-up logged
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex justify-end">
                              <RetentionRowActions
                                memberId={m.memberId}
                                memberName={m.fullName}
                                type="ABSENCE"
                                waLinks={waLinks}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {absentData.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 bg-muted/20 text-xs">
                <span className="text-muted-foreground">
                  Showing {(absentData.page - 1) * absentData.pageSize + 1}–
                  {Math.min(absentData.page * absentData.pageSize, absentData.totalCount)} of{" "}
                  {absentData.totalCount} members
                </span>
                <div className="flex items-center gap-1">
                  <Link prefetch={false}
                    href={`/retention?tab=absent&page=${absentData.page - 1}`}
                    aria-disabled={absentData.page <= 1}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                      absentData.page <= 1
                        ? "pointer-events-none opacity-40"
                        : "hover:bg-muted text-foreground"
                    }`}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Previous
                  </Link>
                  <span className="px-2 text-muted-foreground">
                    Page {absentData.page} of {absentData.totalPages}
                  </span>
                  <Link prefetch={false}
                    href={`/retention?tab=absent&page=${absentData.page + 1}`}
                    aria-disabled={absentData.page >= absentData.totalPages}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                      absentData.page >= absentData.totalPages
                        ? "pointer-events-none opacity-40"
                        : "hover:bg-muted text-foreground"
                    }`}
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Win-Back Section */}
      {tab === "winback" && winbackData && (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Lapsed Duration</th>
                    <th className="px-4 py-3">Past Membership</th>
                    <th className="px-4 py-3">Follow-Up History</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {winbackData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-12 text-center">
                        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground mb-3">
                          <RotateCcw className="h-6 w-6" />
                        </div>
                        <p className="text-base font-medium text-foreground">
                          No expired members found in this bucket.
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          Try switching to &ldquo;All Expired&rdquo; or another lapsed interval.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    winbackData.rows.map((m) => {
                      const waLinks = isMasked
                        ? { winback: null }
                        : {
                            winback: buildWhatsAppLink(m.phoneNumber, templates.winback, {
                              name: m.fullName,
                              gymName: gym.name,
                              days: m.daysSinceExpiry,
                            }),
                          };

                      const winbackType =
                        bucket === "30"
                          ? "WINBACK_30"
                          : bucket === "60"
                          ? "WINBACK_60"
                          : "WINBACK_90";

                      return (
                        <tr key={m.memberId} className="hover:bg-muted/30 transition-colors">
                          <td className="px-4 py-3">
                            <Link prefetch={false}
                              href={`/members/${m.memberId}`}
                              className="font-medium text-foreground hover:text-brand-500 transition-colors block"
                            >
                              {m.fullName}
                            </Link>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatMemberPhone(m.phoneNumber, isMasked)}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-1 font-bold text-xs px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20">
                              <RotateCcw className="h-3 w-3" />
                              Expired {m.daysSinceExpiry} days ago
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <div className="font-medium text-foreground">
                              {m.planName || "Past Membership"} (₹{m.fee.toLocaleString("en-IN")})
                            </div>
                            <div className="text-muted-foreground">
                              Ended {formatIst(m.endDate, "dd MMM yyyy")}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {m.lastFollowedUpAt ? (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1 rounded bg-slate-800/80 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-400 border border-emerald-500/20">
                                  ✓ Contacted {formatIst(m.lastFollowedUpAt, "dd MMM")} by{" "}
                                  {m.lastFollowUpStaff || "Staff"}
                                </span>
                                {m.lastFollowUpOutcome && (
                                  <div className="text-[11px] font-medium text-slate-300">
                                    {m.lastFollowUpOutcome.replace(/_/g, " ")}
                                  </div>
                                )}
                                {m.lastFollowUpNotes && (
                                  <div
                                    className="text-[11px] text-muted-foreground truncate max-w-[200px]"
                                    title={m.lastFollowUpNotes}
                                  >
                                    &ldquo;{m.lastFollowUpNotes}&rdquo;
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground italic">
                                No follow-up logged
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex justify-end">
                              <RetentionRowActions
                                memberId={m.memberId}
                                memberName={m.fullName}
                                type={winbackType}
                                waLinks={waLinks}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {winbackData.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 bg-muted/20 text-xs">
                <span className="text-muted-foreground">
                  Showing {(winbackData.page - 1) * winbackData.pageSize + 1}–
                  {Math.min(winbackData.page * winbackData.pageSize, winbackData.totalCount)} of{" "}
                  {winbackData.totalCount} members
                </span>
                <div className="flex items-center gap-1">
                  <Link prefetch={false}
                    href={`/retention?tab=winback&bucket=${bucket}&page=${winbackData.page - 1}`}
                    aria-disabled={winbackData.page <= 1}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                      winbackData.page <= 1
                        ? "pointer-events-none opacity-40"
                        : "hover:bg-muted text-foreground"
                    }`}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Previous
                  </Link>
                  <span className="px-2 text-muted-foreground">
                    Page {winbackData.page} of {winbackData.totalPages}
                  </span>
                  <Link prefetch={false}
                    href={`/retention?tab=winback&bucket=${bucket}&page=${winbackData.page + 1}`}
                    aria-disabled={winbackData.page >= winbackData.totalPages}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                      winbackData.page >= winbackData.totalPages
                        ? "pointer-events-none opacity-40"
                        : "hover:bg-muted text-foreground"
                    }`}
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Google Review Booster Tab */}
      {tab === "reviews" && reviewsData && (
        <GoogleReviewTable
          rows={reviewsData.rows}
          totalCount={reviewsData.totalCount}
          gymName={gym.name}
          googleReviewUrl={googleReviewUrl}
          isMasked={isMasked}
        />
      )}
    </div>
  );
}

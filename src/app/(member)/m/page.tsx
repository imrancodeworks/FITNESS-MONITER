import { membershipBalance } from "@/shared/payments";
import { formatIst } from "@/shared/ist-date";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { CalendarDays, Dumbbell, Flame, ReceiptText, RefreshCw, ShieldAlert, ShieldCheck, Trophy } from "lucide-react";
import { getMemberSessionId, memberPassToken } from "@/backend/member-auth";
import { getMemberDashboard } from "@/backend/member-app";
import { getAppBaseUrl, publicPayUrl, publicReceiptUrl } from "@/backend/receipt-link";
import { VERIFIED_STATUS_LABELS } from "@/shared/access";
import { formatINR } from "@/shared/payments";
import { istDateKey } from "@/shared/time";
import { cn } from "@/shared/utils";
import MemberPassQr from "@/frontend/components/member/MemberPassQr";
import MemberLogoutButton from "@/frontend/components/member/MemberLogoutButton";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

function safeLink(fn: () => string): string | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export default async function MemberHomePage() {
  await connection();
  const memberId = await getMemberSessionId();
  if (!memberId) redirect("/m/login");
  const data = await getMemberDashboard(memberId);
  if (!data) redirect("/m/login?expired=1");

  const { member, access, streak, latestMembership, daysLeft, pt, payments } = data;
  const base = await getAppBaseUrl();
  const now = new Date();
  const pass = memberPassToken(member.id);
  const brand = member.gym.organization?.name ?? member.gym.name;

  const expired = daysLeft !== null && daysLeft < 0;
  const status = access.allowed
    ? access.expiringSoon
      ? { label: daysLeft === 0 ? "Expires today" : `Expires in ${daysLeft}d`, cls: "bg-amber-400 text-slate-950", icon: ShieldCheck }
      : { label: "Active", cls: "bg-emerald-400 text-slate-950", icon: ShieldCheck }
    : { label: VERIFIED_STATUS_LABELS[access.status], cls: "bg-rose-500 text-white", icon: ShieldAlert };
  const needsRenewal = !access.allowed || access.expiringSoon;
  // The pay button points at whatever is still owed, even when a later renewal is already paid.
  const dueMembership = member.memberships.find((m) => membershipBalance(m).balance > 0.009) ?? latestMembership;
  const payLink = dueMembership && member.gym.upiId ? safeLink(() => publicPayUrl(base, dueMembership.id)) : null;

  // Month calendar (Monday-first) in IST.
  const [y, m] = streak.monthKey.split("-").map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const leading = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const todayKey = istDateKey(now);
  const cells: ({ key: string; day: number } | null)[] = [
    ...Array.from({ length: leading }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => ({ key: `${streak.monthKey}-${String(i + 1).padStart(2, "0")}`, day: i + 1 })),
  ];

  return (
    <div className="space-y-5">
      <header className="flex items-center justify-between">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.2em] text-cyan-400 uppercase">{brand}</p>
          <p className="text-sm text-slate-400">{member.gym.name}</p>
        </div>
        <MemberLogoutButton />
      </header>

      {/* Digital membership card */}
      <section
        className="relative overflow-hidden rounded-3xl border border-slate-700/60 p-5 shadow-[0_30px_60px_-25px_rgb(6_182_212/0.5)]"
        style={{ background: "linear-gradient(135deg, #0f2a3d 0%, #0b1324 55%, #0b2a24 100%)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xl font-bold text-white">{member.fullName}</p>
            <p className="font-mono text-sm text-cyan-200/80">{member.memberId}</p>
          </div>
          <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold", status.cls)}>
            <status.icon className="h-3.5 w-3.5" aria-hidden="true" /> {status.label}
          </span>
        </div>
        <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="w-full space-y-1 text-sm sm:w-auto">
            <p className="text-slate-400">{latestMembership?.plan?.name ?? "Membership"}</p>
            <p className="text-slate-200">
              {latestMembership ? (
                <>
                  {expired ? "Expired" : "Valid till"} <b>{formatIst(latestMembership.endDate, "dd MMM yyyy")}</b>
                </>
              ) : (
                "No active plan"
              )}
            </p>
            {access.status === "REJECTED_UNPAID" && <p className="text-amber-300">Dues: {formatINR(access.balance)}</p>}
            {member.isRoamingAllowed && member.gym.organization && (
              <p className="text-xs text-cyan-300">Valid at all {member.gym.organization.name} branches</p>
            )}
          </div>
          <MemberPassQr initial={pass} />
        </div>
      </section>

      {/* 1-tap renewal */}
      {payLink && (
        <a
          href={payLink}
          className={cn(
            "flex h-14 items-center justify-center gap-2 rounded-2xl text-base font-bold",
            needsRenewal ? "bg-cyan-500 text-slate-950 hover:bg-cyan-400" : "border border-slate-700 text-slate-200 hover:bg-slate-800",
          )}
        >
          <RefreshCw className="h-5 w-5" aria-hidden="true" />
          {access.status === "REJECTED_UNPAID" ? "Pay dues via UPI" : needsRenewal ? "Renew now via UPI" : "Renew early / pay"}
        </a>
      )}

      {/* Attendance streak */}
      <section className="card-surface p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 className="flex items-center gap-2 font-semibold text-white">
            <CalendarDays className="h-4 w-4 text-cyan-400" aria-hidden="true" /> {formatIst(new Date(Date.UTC(y, m - 1, 15)), "MMMM")}
          </h2>
          <div className="flex gap-4 text-sm whitespace-nowrap">
            <span className="inline-flex items-center gap-1 text-slate-300">
              <Trophy className="h-4 w-4 text-emerald-400" aria-hidden="true" /> <b className="tabular">{streak.workoutsThisMonth}</b> workouts
            </span>
            <span className="inline-flex items-center gap-1 text-slate-300">
              <Flame className="h-4 w-4 text-amber-400" aria-hidden="true" /> <b className="tabular">{streak.currentStreak}</b> day streak
            </span>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1.5 text-center text-xs">
          {WEEKDAYS.map((d, i) => (
            <span key={i} className="pb-1 text-[10px] font-semibold text-slate-500">
              {d}
            </span>
          ))}
          {cells.map((c, i) =>
            c ? (
              <span
                key={c.key}
                title={streak.attendedDays.has(c.key) ? "Worked out" : undefined}
                className={cn(
                  "flex aspect-square items-center justify-center rounded-lg tabular",
                  streak.attendedDays.has(c.key)
                    ? "bg-emerald-500 font-bold text-slate-950"
                    : c.key > todayKey
                      ? "text-slate-700"
                      : "bg-slate-900/70 text-slate-400",
                  c.key === todayKey && "ring-2 ring-cyan-400",
                )}
              >
                {c.day}
              </span>
            ) : (
              <span key={`pad-${i}`} />
            ),
          )}
        </div>
        <p className="mt-3 text-[11px] text-slate-500">Green days = checked in (biometric, kiosk or desk).</p>
      </section>

      {/* PT tracker */}
      {pt.length > 0 && (
        <section className="card-surface space-y-3 p-5">
          <h2 className="flex items-center gap-2 font-semibold text-white">
            <Dumbbell className="h-4 w-4 text-violet-400" aria-hidden="true" /> Personal training
          </h2>
          {pt.map((p) => (
            <div key={p.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex items-baseline justify-between">
                <p className="font-medium text-slate-100">with {p.trainerName}</p>
                <p className="text-sm text-slate-300 tabular">
                  <b className="text-xl text-white">{p.remaining}</b> left
                </p>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                <div className="h-full rounded-full bg-violet-400" style={{ width: `${(p.completed / p.total) * 100}%` }} />
              </div>
              <p className="text-xs text-slate-500">
                {p.completed}/{p.total} sessions done · valid till {formatIst(p.endDate, "dd MMM")}
                {p.lastSession && <> · last {formatIst(p.lastSession, "dd MMM")}</>}
                {p.balance > 0.009 && <span className="text-amber-300"> · {formatINR(p.balance)} due</span>}
              </p>
            </div>
          ))}
        </section>
      )}

      {/* Receipts */}
      <section className="card-surface p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold text-white">
          <ReceiptText className="h-4 w-4 text-cyan-400" aria-hidden="true" /> Receipts
        </h2>
        {payments.length === 0 ? (
          <p className="text-sm text-slate-500">No payments yet.</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {payments.map((p) => {
              const url = safeLink(() => publicReceiptUrl(base, p.id));
              return (
                <li key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                  <span className="text-slate-300">
                    {formatIst(p.date, "dd MMM yyyy")}
                    {p.ptPackageId && <span className="ml-1.5 rounded bg-violet-500/15 px-1.5 text-[10px] text-violet-300">PT</span>}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="font-semibold text-white tabular">{formatINR(p.amount)}</span>
                    {url && (
                      <a href={url} className="text-xs font-semibold text-cyan-400 hover:underline">
                        GST receipt
                      </a>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="text-center text-[11px] text-slate-600">Add this page to your home screen for quick access.</p>
    </div>
  );
}

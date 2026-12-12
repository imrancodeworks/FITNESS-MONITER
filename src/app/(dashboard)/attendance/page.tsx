import Link from "next/link";
import { connection } from "next/server";
import {
  Activity,
  CircleCheck,
  CircleX,
  Clock,
  Cpu,
  DoorOpen,
  Fingerprint,
  IndianRupee,
  KeyRound,
  MonitorSmartphone,
  Power,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
  Users,
} from "lucide-react";

import { prisma } from "@/backend/prisma";
import { getCurrentGym } from "@/backend/gym";
import { requirePageCapability } from "@/backend/auth-guard";
import { can, type CapabilitySubject } from "@/shared/permissions";
import { shouldMaskPhones, formatMemberPhone } from "@/backend/phone-mask";
import { getAppBaseUrl } from "@/backend/receipt-link";
import { accessMemberInclude, devicePushToken, isDeviceOnline } from "@/backend/devices";
import {
  CHECK_IN_TYPE_LABELS,
  VERIFIED_STATUS_LABELS,
  evaluateAccess,
  isCheckInType,
  isVerifiedStatus,
} from "@/shared/access";
import { formatINR } from "@/shared/payments";
import { formatIstTime, hourLabel, istDateKey } from "@/shared/time";
import { cn } from "@/shared/utils";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { slotAccessOptions } from "@/backend/slot-access";
import { HourlyTrafficChart, WeeklyHeatmap } from "@/frontend/components/attendance/TrafficCharts";
import AddDeviceForm from "@/frontend/components/attendance/AddDeviceForm";
import { pushAccessListToDevice, rotateDeviceKey, toggleDevice } from "@/backend/actions/devices";

const RANGES = [7, 30, 90] as const;
type Tab = "overview" | "denied" | "devices";

const dateTimeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function StatCard({ label, value, icon: Icon, tone }: { label: string; value: string | number; icon: typeof Users; tone: string }) {
  return (
    <div className="card-surface p-4">
      <div className="flex items-center justify-between">
        <p className="text-[11px] tracking-wider text-slate-500 uppercase">{label}</p>
        <Icon className={cn("h-4 w-4", tone)} aria-hidden="true" />
      </div>
      <p className="mt-1 text-2xl font-bold text-slate-100 tabular">{value}</p>
    </div>
  );
}

export default async function AttendancePage({ searchParams }: PageProps<"/attendance">) {
  await connection();
  const sp = await searchParams;
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const biometricSyncEnabled = await isFeatureEnabled(gym.id, "biometric_sync");
  const canManageDevices = can(ctx, "devices.manage") && biometricSyncEnabled;
  const requestedTab: Tab = sp.tab === "denied" || sp.tab === "devices" ? sp.tab : "overview";
  const tab: Tab = requestedTab === "devices" && !canManageDevices ? "overview" : requestedTab;
  const daysParam = Number(typeof sp.days === "string" ? sp.days : 30);
  const days = (RANGES as readonly number[]).includes(daysParam) ? daysParam : 30;

  const now = new Date();
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const today = istDateKey(now);

  const [todayIn, insideNow, deniedToday, deniedRange] = await Promise.all([
    prisma.attendance.count({ where: { gymId: gym.id, date: today, verifiedStatus: "ALLOWED", punchDirection: "IN" } }),
    prisma.attendance.count({
      where: {
        gymId: gym.id,
        verifiedStatus: "ALLOWED",
        checkOut: null,
        checkIn: { gte: new Date(now.getTime() - 20 * 60 * 60 * 1000) },
      },
    }),
    prisma.attendance.count({ where: { gymId: gym.id, date: today, verifiedStatus: { not: "ALLOWED" } } }),
    prisma.attendance.count({ where: { gymId: gym.id, checkIn: { gte: since }, verifiedStatus: { not: "ALLOWED" } } }),
  ]);

  const tabHref = (t: Tab) => `/attendance?tab=${t}&days=${days}`;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Access &amp; Attendance</h1>
          <p className="mt-1 text-sm text-slate-400">Gate traffic, denied entries and biometric devices for {gym.name}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link prefetch={false}
            href="/attendance/import"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            <UploadCloud className="h-4 w-4" aria-hidden="true" /> Bulk Import
          </Link>
          <Link prefetch={false}
            href="/kiosk"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <MonitorSmartphone className="h-4 w-4" aria-hidden="true" /> Launch kiosk
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Check-ins today" value={todayIn} icon={DoorOpen} tone="text-cyan-400" />
        <StatCard label="Inside now" value={insideNow} icon={Users} tone="text-emerald-400" />
        <StatCard label="Denied today" value={deniedToday} icon={ShieldAlert} tone="text-rose-400" />
        <StatCard label={`Denied (${days}d)`} value={deniedRange} icon={CircleX} tone="text-amber-400" />
      </div>

      {/* Filters: one row above the content */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900/50 p-1" aria-label="Attendance views">
          {(
            [
              ["overview", "Traffic", Activity],
              ["denied", `Denied entries${deniedRange ? ` (${deniedRange})` : ""}`, ShieldAlert],
              ["devices", "Devices", Cpu],
            ] as const
          ).filter(([t]) => t !== "devices" || canManageDevices).map(([t, label, Icon]) => (
            <Link prefetch={false}
              key={t}
              href={tabHref(t)}
              aria-current={tab === t ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                tab === t ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" /> {label}
            </Link>
          ))}
        </nav>
        {tab !== "devices" && (
          <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900/50 p-1" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <Link prefetch={false}
                key={r}
                href={`/attendance?tab=${tab}&days=${r}`}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium",
                  r === days ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200",
                )}
              >
                {r}d
              </Link>
            ))}
          </div>
        )}
      </div>

      {tab === "overview" && <OverviewTab gymId={gym.id} since={since} days={days} />}
      {tab === "denied" && <DeniedTab gymId={gym.id} role={ctx} since={since} now={now} />}
      {tab === "devices" && <DevicesTab gymId={gym.id} now={now} />}
    </div>
  );
}

// ─── Traffic ────────────────────────────────────────────────

async function OverviewTab({ gymId, since, days }: { gymId: string; since: Date; days: number }) {
  // Hour/weekday buckets computed in IST by PostgreSQL. Prisma stores UTC timestamps.
  const buckets = await prisma.$queryRaw<{ dow: number; hour: number; n: number }[]>`
    SELECT
      EXTRACT(ISODOW FROM ("checkIn" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::int AS dow,
      EXTRACT(HOUR   FROM ("checkIn" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::int AS hour,
      COUNT(*)::int AS n
    FROM "Attendance"
    WHERE "gymId" = ${gymId}
      AND "verifiedStatus" = 'ALLOWED'
      AND "punchDirection" = 'IN'
      AND "checkIn" >= ${since}
    GROUP BY 1, 2`;

  const hourly = Array.from({ length: 24 }, () => 0);
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const b of buckets) {
    hourly[b.hour] = (hourly[b.hour] ?? 0) + b.n;
    grid[b.dow - 1]![b.hour] = b.n;
  }
  const total = hourly.reduce((a, b) => a + b, 0);
  const peakHour = total > 0 ? hourly.indexOf(Math.max(...hourly)) : null;
  const morning = hourly.slice(6, 9).reduce((a, b) => a + b, 0);
  const evening = hourly.slice(17, 21).reduce((a, b) => a + b, 0);

  const [bySource, recent] = await Promise.all([
    prisma.attendance.groupBy({
      by: ["checkInType"],
      where: { gymId, verifiedStatus: "ALLOWED", punchDirection: "IN", checkIn: { gte: since } },
      _count: { _all: true },
    }),
    prisma.attendance.findMany({
      where: { gymId },
      orderBy: { checkIn: "desc" },
      take: 12,
      select: {
        id: true,
        checkIn: true,
        checkOut: true,
        checkInType: true,
        verifiedStatus: true,
        deviceSerial: true,
        member: { select: { id: true, fullName: true, memberId: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card-surface p-4">
          <p className="text-[11px] tracking-wider text-slate-500 uppercase">Peak hour ({days}d)</p>
          <p className="mt-1 text-xl font-bold text-cyan-300">
            {peakHour === null ? "—" : `${hourLabel(peakHour)} – ${hourLabel((peakHour + 1) % 24)}`}
          </p>
        </div>
        <div className="card-surface p-4">
          <p className="text-[11px] tracking-wider text-slate-500 uppercase">Morning 6–9 AM</p>
          <p className="mt-1 text-xl font-bold text-slate-100 tabular">
            {total ? `${Math.round((morning / total) * 100)}%` : "—"} <span className="text-sm font-normal text-slate-500">of visits</span>
          </p>
        </div>
        <div className="card-surface p-4">
          <p className="text-[11px] tracking-wider text-slate-500 uppercase">Evening 5–9 PM</p>
          <p className="mt-1 text-xl font-bold text-slate-100 tabular">
            {total ? `${Math.round((evening / total) * 100)}%` : "—"} <span className="text-sm font-normal text-slate-500">of visits</span>
          </p>
        </div>
      </div>

      <section className="card-surface p-5">
        <h2 className="mb-4 text-base font-semibold">Peak-hour density · check-ins per hour</h2>
        {total === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">No check-ins in this period yet.</p>
        ) : (
          <HourlyTrafficChart hourly={hourly} days={days} />
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <section className="card-surface min-w-0 p-5">
          <h2 className="mb-4 text-base font-semibold">Weekly heatmap</h2>
          <WeeklyHeatmap grid={grid} />
        </section>
        <section className="card-surface p-5">
          <h2 className="mb-4 text-base font-semibold">Check-in channel</h2>
          <ul className="space-y-3 text-sm">
            {bySource.length === 0 && <li className="text-slate-500">No data</li>}
            {bySource
              .sort((a, b) => b._count._all - a._count._all)
              .map((s) => {
                const pct = total ? (s._count._all / total) * 100 : 0;
                return (
                  <li key={s.checkInType}>
                    <div className="flex justify-between text-slate-300">
                      <span>{isCheckInType(s.checkInType) ? CHECK_IN_TYPE_LABELS[s.checkInType] : s.checkInType}</span>
                      <span className="tabular text-slate-400">
                        {s._count._all} · {pct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-slate-800">
                      <div className="h-full rounded-full bg-cyan-500" style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                );
              })}
          </ul>
        </section>
      </div>

      <section className="card-surface overflow-hidden">
        <h2 className="border-b border-slate-800 px-5 py-3 text-base font-semibold">Latest gate events</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="text-xs tracking-wider text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-2.5 font-medium">Member</th>
                <th className="px-5 py-2.5 font-medium">In</th>
                <th className="px-5 py-2.5 font-medium">Out</th>
                <th className="px-5 py-2.5 font-medium">Source</th>
                <th className="px-5 py-2.5 font-medium">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {recent.map((r) => {
                const allowed = r.verifiedStatus === "ALLOWED";
                return (
                  <tr key={r.id}>
                    <td className="px-5 py-2.5">
                      <Link prefetch={false} href={`/members/${r.member.id}`} className="font-medium text-slate-100 hover:text-cyan-400">
                        {r.member.fullName}
                      </Link>
                      <span className="ml-2 font-mono text-xs text-slate-500">{r.member.memberId}</span>
                    </td>
                    <td className="px-5 py-2.5 text-slate-300">{dateTimeFmt.format(r.checkIn)}</td>
                    <td className="px-5 py-2.5 text-slate-400">{allowed && r.checkOut ? formatIstTime(r.checkOut) : allowed ? "Inside" : "—"}</td>
                    <td className="px-5 py-2.5 text-slate-400">
                      {isCheckInType(r.checkInType) ? CHECK_IN_TYPE_LABELS[r.checkInType] : r.checkInType}
                      {r.deviceSerial && r.deviceSerial !== "KIOSK" && <span className="ml-1 font-mono text-[11px] text-slate-600">{r.deviceSerial}</span>}
                    </td>
                    <td className="px-5 py-2.5">
                      {allowed ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CircleCheck className="h-4 w-4" aria-hidden="true" /> Allowed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <CircleX className="h-4 w-4" aria-hidden="true" />
                          {isVerifiedStatus(r.verifiedStatus) ? VERIFIED_STATUS_LABELS[r.verifiedStatus] : r.verifiedStatus}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

// ─── Denied entries ─────────────────────────────────────────

async function DeniedTab({ gymId, role, since, now }: { gymId: string; role: CapabilitySubject; since: Date; now: Date }) {
  const maskPhones = await shouldMaskPhones(gymId, role);
  const rows = await prisma.attendance.findMany({
    where: { gymId, checkIn: { gte: since }, verifiedStatus: { not: "ALLOWED" } },
    orderBy: { checkIn: "desc" },
    take: 100,
    select: {
      id: true,
      checkIn: true,
      checkInType: true,
      verifiedStatus: true,
      deviceSerial: true,
      member: {
        select: { id: true, fullName: true, memberId: true, phoneNumber: true, isArchived: true, accessStatus: true, ...accessMemberInclude },
      },
    },
  });
  const slotOptions = await slotAccessOptions(gymId);

  if (rows.length === 0) {
    return (
      <div className="card-surface p-10 text-center text-sm text-slate-400">
        <CircleCheck className="mx-auto mb-3 h-10 w-10 text-emerald-400" aria-hidden="true" />
        No denied entry attempts in this period.
      </div>
    );
  }

  return (
    <section className="card-surface overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm whitespace-nowrap">
          <thead className="border-b border-slate-800 bg-slate-900/50 text-xs tracking-wider text-slate-500 uppercase">
            <tr>
              <th className="px-5 py-3 font-medium">When</th>
              <th className="px-5 py-3 font-medium">Member</th>
              <th className="px-5 py-3 font-medium">Reason at gate</th>
              <th className="px-5 py-3 font-medium">Where</th>
              <th className="px-5 py-3 font-medium">Status now</th>
              <th className="px-5 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {rows.map((r) => {
              const decision = evaluateAccess(r.member, now, slotOptions);
              const reason = isVerifiedStatus(r.verifiedStatus) ? VERIFIED_STATUS_LABELS[r.verifiedStatus] : r.verifiedStatus;
              return (
                <tr key={r.id} className="hover:bg-slate-800/30">
                  <td className="px-5 py-3 text-slate-300">{dateTimeFmt.format(r.checkIn)}</td>
                  <td className="px-5 py-3">
                    <Link prefetch={false} href={`/members/${r.member.id}`} className="font-medium text-slate-100 hover:text-cyan-400">
                      {r.member.fullName}
                    </Link>
                    <div className="font-mono text-[11px] text-slate-500">
                      {r.member.memberId} · {formatMemberPhone(r.member.phoneNumber, maskPhones)}
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                      <ShieldAlert className="h-3 w-3" aria-hidden="true" /> {reason}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-slate-400">
                    {isCheckInType(r.checkInType) ? CHECK_IN_TYPE_LABELS[r.checkInType] : r.checkInType}
                    {r.deviceSerial && r.deviceSerial !== "KIOSK" && <span className="ml-1 font-mono text-[11px] text-slate-600">{r.deviceSerial}</span>}
                  </td>
                  <td className="px-5 py-3">
                    {decision.allowed ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                        <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" /> Resolved
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">
                        {VERIFIED_STATUS_LABELS[decision.status]}
                        {decision.status === "REJECTED_UNPAID" && <> · {formatINR(decision.balance)}</>}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right">
                    {decision.allowed ? (
                      <span className="text-xs text-slate-600">—</span>
                    ) : decision.status === "REJECTED_UNPAID" && decision.membership ? (
                      <Link prefetch={false}
                        href={`/payments/new?membershipId=${decision.membership.id}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-500 px-3 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        <IndianRupee className="h-3.5 w-3.5" aria-hidden="true" /> Collect dues
                      </Link>
                    ) : decision.status === "REJECTED_EXPIRED" ? (
                      <Link prefetch={false}
                        href={`/memberships/renew?memberId=${r.member.id}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-cyan-500 px-3 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Renew
                      </Link>
                    ) : (
                      <Link prefetch={false}
                        href={`/members/${r.member.id}`}
                        className="inline-flex h-8 items-center rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-300 hover:bg-slate-800"
                      >
                        Review
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ─── Devices ────────────────────────────────────────────────

async function DevicesTab({ gymId, now }: { gymId: string; now: Date }) {
  const [devices, queue, baseUrl] = await Promise.all([
    prisma.biometricDevice.findMany({ where: { gymId }, orderBy: { createdAt: "asc" }, take: 100 }),
    prisma.deviceCommand.groupBy({
      by: ["deviceId", "status"],
      where: { gymId, status: { in: ["PENDING", "SENT", "FAILED"] } },
      _count: { _all: true },
    }),
    getAppBaseUrl(),
  ]);
  const host = new URL(baseUrl);
  const queueFor = (id: string, status: string) =>
    queue.find((q) => q.deviceId === id && q.status === status)?._count._all ?? 0;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        {devices.length === 0 && (
          <div className="card-surface p-8 text-center text-sm text-slate-400 md:col-span-2">
            <Fingerprint className="mx-auto mb-3 h-10 w-10 text-slate-600" aria-hidden="true" />
            No biometric devices registered yet.
          </div>
        )}
        {devices.map((d) => {
          const online = d.isEnabled && isDeviceOnline(d.lastHeartbeatAt, now);
          const pending = queueFor(d.id, "PENDING") + queueFor(d.id, "SENT");
          const failed = queueFor(d.id, "FAILED");
          return (
            <div key={d.id} className="card-surface space-y-4 p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-100">{d.deviceName}</p>
                  <p className="font-mono text-xs text-slate-500">
                    SN {d.serialNumber}
                    {d.deviceModel && <> · {d.deviceModel}</>}
                  </p>
                </div>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                    !d.isEnabled
                      ? "bg-slate-800 text-slate-400"
                      : online
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-amber-500/15 text-amber-300",
                  )}
                >
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full",
                      !d.isEnabled ? "bg-slate-500" : online ? "animate-pulse bg-emerald-400" : "bg-amber-400",
                    )}
                  />
                  {!d.isEnabled ? "Disabled" : online ? "Online" : "Offline"}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-slate-500">Last heartbeat</dt>
                  <dd className="text-slate-300">{d.lastHeartbeatAt ? dateTimeFmt.format(d.lastHeartbeatAt) : "Never"}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">IP lock</dt>
                  <dd className="font-mono text-slate-300">{d.ipAddress ?? "Off"}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Access commands queued</dt>
                  <dd className="text-slate-300 tabular">
                    {pending}
                    {failed > 0 && <span className="ml-1 text-rose-400">({failed} failed)</span>}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="flex items-center gap-1 text-slate-500">
                    <KeyRound className="h-3 w-3" aria-hidden="true" /> ADMS server path (keep secret)
                  </dt>
                  <dd>
                    <details>
                      <summary className="cursor-pointer text-slate-400 hover:text-slate-200">Reveal</summary>
                      <code className="mt-1 block rounded bg-slate-950 px-2 py-1 font-mono text-[11px] break-all text-cyan-300">
                        {`${baseUrl}/adms/${devicePushToken(d)}/iclock/cdata`}
                      </code>
                    </details>
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="flex items-center gap-1 text-slate-500">
                    <KeyRound className="h-3 w-3" aria-hidden="true" /> Bridge API key
                  </dt>
                  <dd>
                    <details>
                      <summary className="cursor-pointer text-slate-400 hover:text-slate-200">Reveal</summary>
                      <code className="mt-1 block rounded bg-slate-950 px-2 py-1 font-mono text-[11px] break-all text-cyan-300">
                        {d.secretKey ?? "—"}
                      </code>
                    </details>
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <form action={pushAccessListToDevice.bind(null, d.id)}>
                  <button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-200 hover:bg-slate-800">
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Push access list
                  </button>
                </form>
                <form action={rotateDeviceKey.bind(null, d.id)}>
                  <button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-200 hover:bg-slate-800">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> Rotate key
                  </button>
                </form>
                <form action={toggleDevice.bind(null, d.id)}>
                  <button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-200 hover:bg-slate-800">
                    <Power className="h-3.5 w-3.5" aria-hidden="true" /> {d.isEnabled ? "Disable" : "Enable"}
                  </button>
                </form>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card-surface p-5">
          <h2 className="mb-4 text-base font-semibold">Register a device</h2>
          <AddDeviceForm />
        </section>
        <section className="card-surface space-y-3 p-5 text-sm text-slate-300">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <Clock className="h-4 w-4 text-cyan-400" aria-hidden="true" /> Device setup (ADMS / Cloud Server)
          </h2>
          <ol className="list-decimal space-y-2 pl-5 text-slate-400">
            <li>
              On the device: <b className="text-slate-200">Menu → Comm. → Cloud Server Setting</b> (eSSL: “ADMS”).
            </li>
            <li>
              Server address <code className="rounded bg-slate-950 px-1.5 text-cyan-300">{host.hostname}</code>, port{" "}
              <code className="rounded bg-slate-950 px-1.5 text-cyan-300">{host.port || (host.protocol === "https:" ? "443" : "80")}</code>
              {host.protocol === "https:" && <>, enable HTTPS</>}. Set the server <b className="text-slate-200">path</b> to the
              device&apos;s secret ADMS path shown on its card (<code className="text-slate-300">/adms/&lt;token&gt;/iclock/…</code>).
              Requests without the token are refused. Firmware that cannot set a server path must use the LAN bridge
              (<code className="text-slate-300">/api/hardware/punch</code> with the Bridge API key).
            </li>
            <li>Register the device&apos;s serial number above, then reboot it. It shows “Online” within a minute.</li>
            <li>
              Set each member&apos;s <b className="text-slate-200">Device PIN</b> on their profile to the User ID enrolled on the device.
            </li>
            <li>
              Turnstile lockout: on the device create access <b className="text-slate-200">Group 2</b> with a time zone that allows no
              entry. Members with expired plans or dues are moved to Group 2 automatically and back to Group 1 when they pay.
            </li>
          </ol>
          <p className="text-xs text-slate-500">
            LAN bridges can POST JSON to <code className="text-slate-300">/api/hardware/punch</code> with headers{" "}
            <code className="text-slate-300">X-Device-Serial</code> and <code className="text-slate-300">Authorization: Bearer &lt;key&gt;</code>.
          </p>
        </section>
      </div>
    </div>
  );
}

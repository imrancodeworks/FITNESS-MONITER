import { connection } from "next/server";
import { Clock, QrCode } from "lucide-react";
import { prisma } from "@/backend/prisma";
import { issueScanSession, verifyKioskQrToken } from "@/backend/kiosk";
import CheckinForm from "@/frontend/components/public/CheckinForm";
import { getMemberSessionId } from "@/backend/member-auth";
import { canCheckInAt } from "@/backend/roaming";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";

export default async function KioskCheckinPage({ params, searchParams }: PageProps<"/checkin/[gymId]">) {
  await connection();
  const { gymId } = await params;
  const t = (await searchParams).t;
  const token = typeof t === "string" ? t : "";

  const gym = await prisma.gym.findUnique({ where: { id: gymId }, select: { id: true, name: true } });
  const lifecycle = gym ? await getGymSubscriptionLifecycle(gym.id) : null;
  if (!gym || lifecycle?.status === "SUSPENDED" || lifecycle?.status === "NOT_FOUND") {
    return <div role="status" className="card-surface mt-10 border border-rose-700/40 p-8 text-center"><h1 className="text-xl font-bold text-white">Check-in is temporarily unavailable</h1><p className="mt-2 text-sm text-slate-300">Please contact the gym reception for assistance.</p></div>;
  }
  const valid = Boolean(gym && token && verifyKioskQrToken(gym.id, token));

  // Signed in to the member app on this phone? Offer one-tap check-in.
  let signedInAs: string | null = null;
  const memberId = gym && valid ? await getMemberSessionId() : null;
  if (gym && memberId) {
    const m = await prisma.member.findUnique({ where: { id: memberId }, select: { fullName: true, gymId: true, isRoamingAllowed: true, isArchived: true } });
    if (m && !m.isArchived && (await canCheckInAt(m, gym.id))) signedInAs = m.fullName.split(/\s+/)[0] ?? m.fullName;
  }

  if (!gym || !valid) {
    return (
      <div className="card-surface mt-10 p-8 text-center">
        <Clock className="mx-auto mb-4 h-12 w-12 text-amber-400" aria-hidden="true" />
        <h1 className="text-xl font-bold text-white">This code has expired</h1>
        <p className="mt-2 text-sm text-slate-400">
          Check-in codes refresh every 15 seconds. Please scan the QR on the reception screen again.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="text-center">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/10 ring-1 ring-cyan-500/30">
          <QrCode className="h-7 w-7 text-cyan-400" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-white">{gym.name}</h1>
        <p className="text-sm text-slate-400">Contactless check-in</p>
      </div>
      <CheckinForm
        session={issueScanSession(gym.id)}
        gymId={gym.id}
        signedInAs={signedInAs}
        hasFingerprintFeature={await isFeatureEnabled(gym.id, "mobile_fingerprint_checkin")}
      />
    </div>
  );
}

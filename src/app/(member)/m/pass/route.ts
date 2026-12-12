import { NextResponse } from "next/server";
import { getMemberSessionId, memberPassToken } from "@/backend/member-auth";
import { prisma } from "@/backend/prisma";
import { guardFeatureForApi } from "@/backend/feature-flags";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";

export const dynamic = "force-dynamic";

/** Fresh rotating member-pass token for the digital card QR. */
export async function GET() {
  const memberId = await getMemberSessionId();
  if (!memberId) return NextResponse.json({ error: "Signed out" }, { status: 401 });

  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: { gymId: true, isArchived: true },
  });
  if (!member || member.isArchived) return NextResponse.json({ error: "Member not found" }, { status: 404 });
  const lifecycle = await getGymSubscriptionLifecycle(member.gymId);
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") return NextResponse.json({ error: "SUBSCRIPTION_SUSPENDED" }, { status: 403, headers: { "Cache-Control": "no-store" } });

  const guard = await guardFeatureForApi(member.gymId, "member_app_otp");
  if (guard) return guard;

  return NextResponse.json(memberPassToken(memberId), { headers: { "Cache-Control": "no-store" } });
}

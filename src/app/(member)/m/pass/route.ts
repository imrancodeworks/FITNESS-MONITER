import { NextResponse } from "next/server";
import { getMemberSessionId, memberPassToken } from "@/lib/member-auth";
import { prisma } from "@/lib/prisma";
import { guardFeatureForApi } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

/** Fresh rotating member-pass token for the digital card QR. */
export async function GET() {
  const memberId = await getMemberSessionId();
  if (!memberId) return NextResponse.json({ error: "Signed out" }, { status: 401 });

  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: { gymId: true },
  });
  if (!member) return NextResponse.json({ error: "Member not found" }, { status: 404 });

  const guard = await guardFeatureForApi(member.gymId, "member_app_otp");
  if (guard) return guard;

  return NextResponse.json(memberPassToken(memberId), { headers: { "Cache-Control": "no-store" } });
}

import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/backend/prisma";
import { createMemberSession, verifyMemberLink } from "@/backend/member-auth";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";

export const dynamic = "force-dynamic";

/** Staff-shared sign-in link (WhatsApp): /m/auth/link?t=<signed, 7-day token>. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("t") ?? "";
  let memberId: string | null = null;
  try {
    memberId = verifyMemberLink(token);
  } catch {
    memberId = null;
  }
  const member = memberId
    ? await prisma.member.findUnique({ where: { id: memberId }, select: { id: true, gymId: true, isArchived: true } })
    : null;
  if (!member || member.isArchived) {
    return NextResponse.redirect(new URL("/m/login?expired=1", req.url));
  }
  const lifecycle = await getGymSubscriptionLifecycle(member.gymId);
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") return NextResponse.redirect(new URL("/subscription-paused", req.url));
  const enabled = await isFeatureEnabled(member.gymId, "member_app_otp");
  if (!enabled) {
    return new NextResponse("Member portal is not enabled for your gym.", { status: 403 });
  }
  await createMemberSession(member.id);
  return NextResponse.redirect(new URL("/m", req.url));
}

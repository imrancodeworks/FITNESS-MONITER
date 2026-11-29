import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { createMemberSession, verifyMemberLink } from "@/lib/member-auth";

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
    ? await prisma.member.findUnique({ where: { id: memberId }, select: { id: true, isArchived: true } })
    : null;
  if (!member || member.isArchived) {
    return NextResponse.redirect(new URL("/m/login?expired=1", req.url));
  }
  await createMemberSession(member.id);
  return NextResponse.redirect(new URL("/m", req.url));
}

import { NextResponse } from "next/server";
import { getMemberSessionId, memberPassToken } from "@/lib/member-auth";

export const dynamic = "force-dynamic";

/** Fresh rotating member-pass token for the digital card QR. */
export async function GET() {
  const memberId = await getMemberSessionId();
  if (!memberId) return NextResponse.json({ error: "Signed out" }, { status: 401 });
  return NextResponse.json(memberPassToken(memberId), { headers: { "Cache-Control": "no-store" } });
}

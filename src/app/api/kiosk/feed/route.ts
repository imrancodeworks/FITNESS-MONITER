import { log } from "@/lib/logger";
import { NextResponse } from "next/server";
import { staffForRoute } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { getKioskFeed } from "@/lib/kiosk-feed";
import { getAppBaseUrl } from "@/lib/receipt-link";

export const dynamic = "force-dynamic";

/** Polled by the reception kiosk every few seconds: rotating QR + live punch feed. */
export async function GET() {
  const auth = await staffForRoute("desk.operate");
  if (!auth.ok) return auth.response;
  try {
    const gym = await getCurrentGym();
    const feed = await getKioskFeed(gym.id, await getAppBaseUrl());
    return NextResponse.json(feed, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    log.error("api.kiosk.feed", "failed", err);
    return NextResponse.json({ error: "Feed unavailable" }, { status: 500 });
  }
}

import { log } from "@/backend/logger";
import { NextResponse } from "next/server";
import { staffForRoute } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { getKioskFeed } from "@/backend/kiosk-feed";
import { getAppBaseUrl } from "@/backend/receipt-link";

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

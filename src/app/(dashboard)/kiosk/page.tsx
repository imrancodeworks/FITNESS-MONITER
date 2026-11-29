import { requirePageCapability } from "@/lib/auth-guard";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getCurrentGym } from "@/lib/gym";
import { getKioskFeed } from "@/lib/kiosk-feed";
import { getAppBaseUrl } from "@/lib/receipt-link";
import { initials } from "@/lib/access";
import KioskScreen from "@/components/kiosk/KioskScreen";

export const metadata: Metadata = { title: "Reception Kiosk" };

export default async function KioskPage() {
  await connection();
  // Role check on the page itself: the layout is not a security boundary.
  await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const feed = await getKioskFeed(gym.id, await getAppBaseUrl());
  return <KioskScreen gymName={gym.name} gymInitials={initials(gym.name)} initialFeed={feed} />;
}

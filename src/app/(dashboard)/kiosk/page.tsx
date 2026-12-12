import { requirePageCapability } from "@/backend/auth-guard";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getCurrentGym } from "@/backend/gym";
import { getKioskFeed } from "@/backend/kiosk-feed";
import { getAppBaseUrl } from "@/backend/receipt-link";
import { initials } from "@/shared/access";
import KioskScreen from "@/frontend/components/kiosk/KioskScreen";

export const metadata: Metadata = { title: "Reception Kiosk" };

export default async function KioskPage() {
  await connection();
  // Role check on the page itself: the layout is not a security boundary.
  await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const feed = await getKioskFeed(gym.id, await getAppBaseUrl());
  return <KioskScreen gymName={gym.name} gymInitials={initials(gym.name)} initialFeed={feed} />;
}

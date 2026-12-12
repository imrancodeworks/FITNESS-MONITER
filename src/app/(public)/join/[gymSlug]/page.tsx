import { notFound } from "next/navigation";
import { prisma } from "@/backend/prisma";
import RateCardJoinView from "@/frontend/components/public/RateCardJoinView";
import { getGymSubscriptionLifecycle, isFeatureEffectivelyEnabled } from "@/backend/entitlements";

interface PageProps {
  params: Promise<{ gymSlug: string }>;
  searchParams: Promise<{ ref?: string }>;
}

export default async function JoinGymRateCardPage({ params, searchParams }: PageProps) {
  const { gymSlug } = await params;
  const { ref } = await searchParams;

  if (!gymSlug) notFound();

  const gym = await prisma.gym.findUnique({
    where: { slug: gymSlug },
    select: {
      id: true,
      name: true,
      slug: true,
      phone: true,
      city: true,
      address: true,
      settings: { where: { key: "public_rate_card" }, select: { value: true }, take: 1 },
    },
  });

  if (!gym || !gym.slug) notFound();

  const [lifecycle, rateCardEnabled] = await Promise.all([
    getGymSubscriptionLifecycle(gym.id),
    isFeatureEffectivelyEnabled(gym.id, "public_rate_card"),
  ]);
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND" || !rateCardEnabled) notFound();

  const publicRateCard = gym.settings[0]?.value;
  const enabled = publicRateCard !== "false" && publicRateCard !== "0" && publicRateCard !== "disabled";
  if (!enabled) notFound();

  return (
    <RateCardJoinView
      gymName={gym.name}
      gymSlug={gym.slug}
      refPostId={ref}
      gymPhone={gym.phone}
      city={gym.city}
      address={gym.address}
    />
  );
}

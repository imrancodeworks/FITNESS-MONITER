import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { isFeatureEnabled } from "@/lib/feature-flags";
import RateCardJoinView from "@/components/public/RateCardJoinView";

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
    },
  });

  if (!gym || !gym.slug) notFound();

  const enabled = await isFeatureEnabled(gym.id, "public_rate_card");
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

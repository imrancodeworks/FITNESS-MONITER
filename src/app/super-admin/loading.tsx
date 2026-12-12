import { PageSkeleton } from "@/frontend/components/ui/Skeleton";

export default function PlatformLoading() {
  return <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10"><PageSkeleton cards={3} /></main>;
}

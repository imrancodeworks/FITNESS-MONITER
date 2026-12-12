import { PageSkeleton } from "@/frontend/components/ui/Skeleton";

export default function TrainerLoading() {
  return <div className="p-4"><PageSkeleton cards={2} rows={4} /></div>;
}

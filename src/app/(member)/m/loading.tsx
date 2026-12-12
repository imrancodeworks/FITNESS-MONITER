import { PageSkeleton } from "@/frontend/components/ui/Skeleton";

export default function MemberLoading() {
  return <div className="p-4"><PageSkeleton cards={1} rows={3} /></div>;
}

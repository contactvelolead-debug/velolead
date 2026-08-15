import { Skeleton, SkeletonStatStrip } from "@/components/ui";

export default function SalespeopleLoading() {
  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div className="space-y-1.5"><Skeleton className="h-7 w-24" /><Skeleton className="h-4 w-56" /></div>
        <Skeleton className="h-9 w-32 rounded-lg" />
      </div>
      <Skeleton className="h-9 w-48 rounded-lg" />
      <SkeletonStatStrip count={3} />
      <div className="space-y-3">
        {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}
      </div>
    </div>
  );
}

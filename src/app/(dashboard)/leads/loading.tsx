import { Skeleton, SkeletonCard } from "@/components/ui";

export default function LeadsLoading() {
  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-8 w-16 rounded-lg" />
      </div>
      {/* Top cards */}
      <SkeletonCard />
      <SkeletonCard />
      <SkeletonCard />
      {/* All leads row */}
      <Skeleton className="h-5 w-28 mt-2" />
      <div className="space-y-2">
        {[...Array(4)].map((_, i) => (
          <Skeleton key={i} className="h-16 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

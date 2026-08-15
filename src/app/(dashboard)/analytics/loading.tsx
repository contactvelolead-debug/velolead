import { Skeleton } from "@/components/ui";

export default function AnalyticsLoading() {
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-9 w-48 rounded-lg" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
      </div>
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-32 w-full rounded-xl" />
    </div>
  );
}

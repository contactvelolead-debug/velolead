import { Skeleton } from "@/components/ui";

export default function FollowUpsLoading() {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Skeleton className="h-7 w-36" />
        <Skeleton className="h-4 w-72" />
      </div>
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <div className="bg-white border border-border rounded-xl p-4 space-y-4">
        <Skeleton className="h-5 w-32" />
        {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-lg" />)}
      </div>
      <Skeleton className="h-11 w-44 rounded-lg" />
    </div>
  );
}

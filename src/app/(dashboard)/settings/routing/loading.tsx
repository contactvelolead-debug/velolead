import { Skeleton } from "@/components/ui";

export default function RoutingLoading() {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="bg-white border border-border rounded-xl p-4 space-y-3">
        <Skeleton className="h-5 w-44" />
        {[...Array(3)].map((_, i) => (
          <div key={i} className="space-y-1">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ))}
      </div>
      <div className="bg-white border border-border rounded-xl p-4 space-y-2.5">
        <Skeleton className="h-5 w-36" />
        {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-14 w-full rounded-lg" />)}
      </div>
      <Skeleton className="h-11 w-44 rounded-lg" />
    </div>
  );
}

import { Skeleton } from "@/components/ui";

export default function NewLeadLoading() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-4 w-20" />
      <div className="bg-white border border-border rounded-xl p-4 shadow-card space-y-5">
        <div className="space-y-1">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-72" />
        </div>
        {[...Array(4)].map((_, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        ))}
        <Skeleton className="h-12 w-full rounded-lg" />
      </div>
    </div>
  );
}

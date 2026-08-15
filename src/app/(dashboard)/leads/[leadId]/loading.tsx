import { Skeleton } from "@/components/ui";

export default function LeadDetailLoading() {
  return (
    <div className="space-y-4">
      {/* Back */}
      <Skeleton className="h-4 w-20" />

      {/* Lead info card */}
      <div className="bg-white border border-border rounded-xl p-4 shadow-card space-y-3">
        <div className="flex items-start justify-between gap-3">
          <Skeleton className="h-6 w-40" />
          <div className="flex gap-2">
            <Skeleton className="h-5 w-14 rounded-full" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
        </div>
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-full rounded-lg" />
        <div className="flex gap-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-32" />
        </div>
      </div>

      {/* Status pills */}
      <div>
        <Skeleton className="h-3 w-16 mb-2" />
        <div className="flex flex-wrap gap-2">
          {[...Array(6)].map((_, i) => (
            <Skeleton key={i} className="h-8 w-24 rounded-full" />
          ))}
        </div>
      </div>

      {/* Chat */}
      <div>
        <Skeleton className="h-3 w-24 mb-3" />
        <div className="space-y-2.5">
          <div className="flex justify-end">
            <Skeleton className="h-16 w-3/4 rounded-2xl" />
          </div>
          <div className="flex justify-start">
            <Skeleton className="h-12 w-2/3 rounded-2xl" />
          </div>
          <div className="flex justify-end">
            <Skeleton className="h-10 w-1/2 rounded-2xl" />
          </div>
        </div>
        {/* Compose skeleton */}
        <div className="mt-3 flex gap-2">
          <Skeleton className="flex-1 h-[60px] rounded-lg" />
          <Skeleton className="w-16 h-[60px] rounded-lg" />
        </div>
      </div>
    </div>
  );
}

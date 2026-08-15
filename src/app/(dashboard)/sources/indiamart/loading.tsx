import { Skeleton } from "@/components/ui";

export default function IndiaMartLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-4 w-20" />
      <div className="space-y-1">
        <Skeleton className="h-7 w-36" />
        <Skeleton className="h-4 w-80" />
      </div>
      {/* Status card */}
      <div className="bg-white border border-border rounded-xl p-4 space-y-2">
        <div className="flex gap-2">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <Skeleton className="h-3.5 w-36" />
        <div className="flex gap-3">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      {/* Form card */}
      <div className="bg-white border border-border rounded-xl p-4 space-y-4">
        <Skeleton className="h-5 w-32" />
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="h-3 w-64" />
        </div>
        <Skeleton className="h-11 w-28 rounded-lg" />
      </div>
    </div>
  );
}

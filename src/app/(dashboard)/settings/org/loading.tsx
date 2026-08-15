import { Skeleton } from "@/components/ui";

export default function OrgSettingsLoading() {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72" />
      </div>
      <div className="bg-white border border-border rounded-xl p-4 shadow-card space-y-5">
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-11 w-full rounded-lg" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-40" />
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-14 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-11 w-32 rounded-lg" />
      </div>
      <div className="bg-white border border-border rounded-xl p-4 shadow-card space-y-3">
        <Skeleton className="h-5 w-44" />
        <Skeleton className="h-11 w-full rounded-lg" />
      </div>
    </div>
  );
}

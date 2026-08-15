import { Skeleton } from "@/components/ui";

export default function AgencyLoading() {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5"><Skeleton className="h-7 w-24" /><Skeleton className="h-4 w-48" /></div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
      </div>
      <Skeleton className="h-4 w-20" />
      {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}
    </div>
  );
}

import { Skeleton } from "@/components/ui";

export default function BillingLoading() {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5"><Skeleton className="h-7 w-28" /><Skeleton className="h-4 w-64" /></div>
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-4 w-36" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="h-56 rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
    </div>
  );
}

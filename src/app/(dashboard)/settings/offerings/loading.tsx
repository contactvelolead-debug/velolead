import { Skeleton } from "@/components/ui";

export default function OfferingsSettingsLoading() {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-80" />
      </div>
      {[...Array(2)].map((_, i) => (
        <div key={i} className="bg-white border border-border rounded-xl p-4 shadow-card space-y-4">
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-11 w-40 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

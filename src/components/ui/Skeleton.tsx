import { cn } from "@/lib/cn";

interface SkeletonProps {
  className?: string;
}

/** Single shimmer block — compose to build loading states. */
export function Skeleton({ className }: SkeletonProps) {
  return (
    <div
      className={cn("animate-pulse rounded-lg bg-gray-200", className)}
      aria-hidden
    />
  );
}

/** Pre-composed lead card skeleton. */
export function SkeletonCard() {
  return (
    <div className="bg-white border border-border rounded-xl shadow-card p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-5 w-14 rounded-full" />
      </div>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-10 w-full rounded-lg" />
    </div>
  );
}

/** Pre-composed stat strip skeleton. */
export function SkeletonStatStrip({ count = 3 }: { count?: number }) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${count}, 1fr)` }}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-white border border-border rounded-xl p-4 text-center space-y-2">
          <Skeleton className="h-8 w-16 mx-auto" />
          <Skeleton className="h-3 w-20 mx-auto rounded-full" />
        </div>
      ))}
    </div>
  );
}

import Link from "next/link";

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas flex flex-col items-center justify-start px-4 py-10">
      {/* Wordmark */}
      <Link
        href="/dashboard"
        className="mb-8 text-[1.25rem] font-bold text-brand tracking-tight hover:text-brand-dark transition-colors"
      >
        Velolead
      </Link>

      {/* Centered card container */}
      <div className="w-full max-w-[480px]">
        {children}
      </div>
    </div>
  );
}

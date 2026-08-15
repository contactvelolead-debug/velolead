import Link from "next/link";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-canvas font-sans flex flex-col items-center justify-center px-4 text-center">
      <span className="text-5xl mb-4" aria-hidden>🧭</span>
      <h1 className="text-2xl font-extrabold text-ink">Page not found</h1>
      <p className="mt-2 text-sm text-gray-500 max-w-xs">
        The page you&apos;re looking for doesn&apos;t exist or may have moved.
      </p>
      <Link
        href="/dashboard"
        className="mt-6 inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg bg-brand hover:bg-brand-dark text-white text-sm font-bold transition-colors"
      >
        Back to dashboard
      </Link>
    </div>
  );
}

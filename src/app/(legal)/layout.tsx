import Link from "next/link";

// Public legal pages — own minimal chrome, no auth, no dashboard nav.
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas font-sans text-ink">
      <header className="border-b border-border bg-white">
        <div className="max-w-2xl mx-auto px-4 min-h-14 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <Link href="/" className="font-bold text-brand tracking-tight">Velolead</Link>
          <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500">
            <Link href="/about" className="hover:text-ink">About</Link>
            <Link href="/privacy" className="hover:text-ink">Privacy</Link>
            <Link href="/terms" className="hover:text-ink">Terms</Link>
            <Link href="/refund" className="hover:text-ink">Refund</Link>
            <Link href="/shipping" className="hover:text-ink">Shipping</Link>
            <Link href="/contact" className="hover:text-ink">Contact</Link>
          </nav>
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-10">{children}</main>
    </div>
  );
}

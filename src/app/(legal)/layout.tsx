import Link from "next/link";

// Public legal pages — own minimal chrome, no auth, no dashboard nav.
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas font-sans text-ink">
      <header className="border-b border-border bg-white">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/" className="font-bold text-brand tracking-tight">Velolead</Link>
          <nav className="flex items-center gap-4 text-sm text-gray-500">
            <Link href="/privacy" className="hover:text-ink">Privacy</Link>
            <Link href="/terms" className="hover:text-ink">Terms</Link>
            <Link href="/refund" className="hover:text-ink">Refund</Link>
            <Link href="/contact" className="hover:text-ink">Contact</Link>
          </nav>
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-10">{children}</main>
    </div>
  );
}

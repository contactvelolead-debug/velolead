import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Inter } from "next/font/google";
import "./globals.css";

// Inter loaded once, CSS variable available on every page via <html>.
// Existing inline-styled pages are unaffected; new Tailwind components use font-sans.
const inter = Inter({
  subsets:  ["latin"],
  variable: "--font-inter",
  display:  "swap",
});

// Read straight from process.env rather than the validated env module: this file
// is the root layout, so anything it imports is pulled into EVERY route — including
// the generated /opengraph-image one, where the env module is not available and the
// build fails with a bare "Invalid URL". NEXT_PUBLIC_ vars are inlined at build time,
// so this is the same value with none of the coupling.
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

export const metadata: Metadata = {
  // metadataBase makes every relative asset (the OG card, the icon) resolve to an
  // absolute URL. Without it, a shared link previews with a broken image because
  // WhatsApp cannot resolve "/opengraph-image" on its own.
  metadataBase: new URL(APP_URL),
  title: {
    default:  "Velolead",
    template: "%s · Velolead",
  },
  description:
    "WhatsApp-first lead response for Indian businesses. Every lead answered in under a minute, qualified in Hinglish, with only the hottest pushed to your phone.",
  applicationName: "Velolead",
  openGraph: {
    type:        "website",
    siteName:    "Velolead",
    title:       "Velolead — every lead answered in under a minute",
    description:
      "WhatsApp-first lead response in Hindi and Hinglish. The hottest leads reach you with a call-now button — no dashboard to check.",
    locale:      "en_IN",
  },
  twitter: {
    card:  "summary_large_image",
    title: "Velolead — every lead answered in under a minute",
    description: "WhatsApp-first lead response for Indian businesses.",
  },
  // Search engines must not index the app itself. The dashboard sits behind auth,
  // but sign-in and the legal pages are public and would otherwise be crawled.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider>
      <html lang="en" className={inter.variable}>
        <body>{children}</body>
      </html>
    </ClerkProvider>
  );
}

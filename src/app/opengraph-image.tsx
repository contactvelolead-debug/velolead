/**
 * Link-preview card — the image WhatsApp, LinkedIn and X show when someone
 * shares a Velolead link.
 *
 * This matters more than it looks: the product is sold over WhatsApp, so the
 * first thing a prospective agency sees is this card in a chat. Without it the
 * link renders as a bare grey box, which reads as an unfinished product.
 *
 * Next.js serves this automatically at /opengraph-image — no route to register
 * and no path to update. To replace it with a designed image, delete this file
 * and drop in opengraph-image.png (1200x630) in the same folder.
 */
import { ImageResponse } from "next/og";

// Rendered per request, never at build time. next/og's bundled @vercel/og resolves
// its font file through fileURLToPath, which throws "Invalid URL" on Windows during
// static prerender — so a build on a Windows machine fails on this route alone while
// the app itself is fine. Generating on demand skips prerender entirely and costs
// nothing: link scrapers fetch this once and cache it.
export const dynamic = "force-dynamic";

export const alt = "Velolead — WhatsApp speed-to-lead for Indian businesses";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Brand tokens from tailwind.config.ts — keep in step with the app.
// satori renders this with no stylesheet, so the hex has to be imported.
import { BRAND, BRAND_LIGHT } from "@/lib/brandColors";
const INK = "#1A1A1A";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#F7F8FA",
          padding: 72,
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 16,
              background: `linear-gradient(135deg, ${BRAND_LIGHT}, ${BRAND})`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fff",
              fontSize: 38,
              fontWeight: 700,
            }}
          >
            V
          </div>
          <div style={{ fontSize: 34, fontWeight: 700, color: BRAND, letterSpacing: -0.5 }}>
            Velolead
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            style={{
              fontSize: 68,
              fontWeight: 800,
              color: INK,
              lineHeight: 1.1,
              letterSpacing: -2,
              maxWidth: 900,
            }}
          >
            Every lead answered in under a minute.
          </div>
          <div style={{ fontSize: 32, color: "#5B6564", maxWidth: 880, lineHeight: 1.4 }}>
            WhatsApp-first lead response in Hindi and Hinglish. The hottest leads
            reach you with a call-now button — no dashboard to check.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ height: 6, width: 96, background: BRAND, borderRadius: 3 }} />
          <div style={{ fontSize: 26, color: "#5B6564" }}>Built for Indian businesses</div>
        </div>
      </div>
    ),
    size,
  );
}

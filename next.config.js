/** @type {import('next').NextConfig} */

// Security response headers applied to every route.
// Deliberately NOT setting a Content-Security-Policy here — Clerk, Razorpay
// checkout.js and the Facebook SDK inject scripts/iframes and inline styles are
// used throughout, so a CSP needs careful per-source tuning + live testing.
// Tracked as a follow-up in PRODUCTION.md.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" }, // dashboard must not be iframed (clickjacking)
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // HSTS — only honoured over HTTPS; harmless on http during local dev.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig = {
  // pg-boss and Prisma use Node APIs — keep them out of the edge/client bundle.
  serverExternalPackages: ["pg-boss", "@prisma/client"],

  // Enable instrumentation.ts (Next 14.2) so Sentry initialises at server boot.
  experimental: {
    instrumentationHook: true,
  },

  // Don't leak the framework version.
  poweredByHeader: false,

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

module.exports = nextConfig;

/**
 * Next.js instrumentation hook — runs once when the server process boots.
 * Initialises Sentry for the WEB process (Node runtime only). The standalone
 * worker initialises Sentry separately in worker/index.ts.
 *
 * No-op when SENTRY_DSN is unset (see @/lib/sentry), so local dev boots fine.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initSentry } = await import("@/lib/sentry");
    initSentry("web");
  }
}

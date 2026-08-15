/**
 * Single error-reporting hook for the whole app.
 *
 * ALWAYS logs via the structured logger. On the server + worker it ALSO forwards
 * to Sentry (when SENTRY_DSN is configured). The Sentry path is reached through a
 * server-gated dynamic import so the client bundle never pulls in Sentry or the
 * env loader — browser errors stay console-only and cost nothing extra.
 */
import { logger } from "@/lib/logger";

export function reportError(err: unknown, context: Record<string, unknown> = {}): void {
  logger.error(
    { ...context, err: err instanceof Error ? err.stack ?? err.message : String(err) },
    "reportError",
  );

  // Server/worker only — keeps Sentry (and @/lib/env) out of the client bundle.
  // The dynamic import resolves to the already-loaded module on the server, so
  // capture happens immediately; on the client this branch never runs.
  if (typeof window === "undefined") {
    void import("@/lib/sentry")
      .then(({ captureError }) => captureError(err, context))
      .catch(() => {
        /* never let monitoring break error reporting */
      });
  }
}

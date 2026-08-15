/**
 * Sentry wrapper — the ONE place error monitoring is configured.
 *
 * Server + worker only. This module is never pulled into the client bundle:
 * reportError() reaches it through a server-gated dynamic import, so browser
 * code keeps console-only behaviour and pays no runtime cost.
 *
 * If SENTRY_DSN is unset we stay fully console-only — the app and worker boot
 * and run normally without Sentry.
 *
 * Cost control (per the "keep it cheap" constraint): tracesSampleRate and
 * profilesSampleRate are 0, so there is NO performance/tracing instrumentation
 * on the hot per-lead success path. Only explicit captureException() calls
 * routed through reportError are sent.
 */
import * as Sentry from "@sentry/nextjs";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

export type ProcessTag = "web" | "worker";

let active = false; // true once Sentry.init succeeded
let initStarted = false; // guards against double init within a process

function resolveEnvironment(): string {
  return env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || "development";
}

/**
 * Initialise Sentry for this process. Idempotent. Safe to call when SENTRY_DSN
 * is unset (becomes a no-op and the process keeps console-only reporting).
 *
 * @param processTag distinguishes worker vs web errors in Sentry (set as a tag
 *                    and folded into the release name).
 */
export function initSentry(processTag: ProcessTag): void {
  if (initStarted) return;
  initStarted = true;

  if (!env.SENTRY_DSN) {
    logger.info(
      { process: processTag },
      "Sentry disabled (SENTRY_DSN unset) — console-only error reporting",
    );
    return;
  }

  try {
    const baseRelease = env.SENTRY_RELEASE || undefined;
    Sentry.init({
      dsn: env.SENTRY_DSN,
      environment: resolveEnvironment(),
      // Suffix the release with the process so worker/web builds are
      // distinguishable even when they share a git SHA.
      release: baseRelease ? `${baseRelease}-${processTag}` : undefined,
      // Errors only — no perf/tracing overhead on hot paths.
      tracesSampleRate: 0,
      profilesSampleRate: 0,
    });
    // Tag every event from this process so worker vs web errors are filterable.
    Sentry.setTag("process", processTag);
    active = true;
    logger.info(
      { process: processTag, environment: resolveEnvironment() },
      "Sentry initialised",
    );
  } catch (err) {
    logger.warn(
      { process: processTag, err: String(err) },
      "Sentry init failed — continuing with console-only reporting",
    );
  }
}

/** Best-effort exception capture. Never throws; a no-op when Sentry is inactive. */
export function captureError(err: unknown, context: Record<string, unknown> = {}): void {
  if (!active) return;
  try {
    Sentry.captureException(err instanceof Error ? err : new Error(String(err)), {
      extra: context,
    });
  } catch {
    /* monitoring must never break the caller */
  }
}

/** Flush queued events before the process exits (used on the worker fatal path). */
export async function flushSentry(timeoutMs = 2000): Promise<void> {
  if (!active) return;
  try {
    await Sentry.flush(timeoutMs);
  } catch {
    /* ignore — best effort on shutdown */
  }
}

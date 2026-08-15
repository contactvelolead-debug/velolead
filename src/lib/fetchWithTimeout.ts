/**
 * fetch() with a hard timeout.
 *
 * Node's fetch has NO default timeout. A server that accepts the connection and
 * then never responds leaves the promise pending forever — and in the worker
 * that means a pg-boss job slot is held for good. Lose enough slots to a stalled
 * IndiaMART or Graph endpoint and the whole queue stops draining, which reads as
 * "Velolead stopped working" while every health check still says fine.
 *
 * pg-boss can only retry a job that FAILS. A job that hangs is never retried, so
 * a timeout is what converts an invisible stall into a normal, retryable error.
 *
 * Browser-side fetches don't need this — the browser cancels on navigation and a
 * spinner is visible to the user. This is for server and worker calls.
 */

/** Default ceiling for an outbound API call. Generous, but always finite. */
export const DEFAULT_FETCH_TIMEOUT_MS = 20_000;

export class FetchTimeoutError extends Error {
  constructor(url: string, ms: number) {
    // The URL can carry query params; keep only origin+path so a token in a
    // query string never reaches the logs.
    let safe = url;
    try {
      const u = new URL(url);
      safe = `${u.origin}${u.pathname}`;
    } catch {
      /* not a parseable URL — fall through with the raw string */
    }
    super(`fetch timed out after ${ms}ms: ${safe}`);
    this.name = "FetchTimeoutError";
  }
}

/**
 * Drop-in replacement for `fetch` that aborts after `timeoutMs`.
 *
 * Throws FetchTimeoutError on timeout so callers (and pg-boss) see a real
 * failure they can retry, rather than a promise that never settles.
 */
export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    // AbortError is what our own timer produces; translate it into something
    // that names the real cause instead of the generic "This operation was
    // aborted" a caller would otherwise have to guess at.
    if (err instanceof Error && err.name === "AbortError") {
      throw new FetchTimeoutError(input, timeoutMs);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

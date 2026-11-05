/**
 * Something awaitable that starts a service, and tries again if the start failed.
 *
 * Kept apart from boss.ts so a test can run it without pg-boss, which connects to the
 * database as soon as it is imported. Awaiting it fails fast during an outage, which
 * lets the caller answer 500 so the provider redelivers.
 */
export function retryableStart(start: () => Promise<unknown>): PromiseLike<void> {
  let current: Promise<void> | null = null;

  const ready = (): Promise<void> => {
    if (!current) {
      current = start().then(
        () => undefined,
        (err) => {
          current = null;
          throw err;
        },
      );
    }
    return current;
  };

  ready().catch((err) => console.error("[pg-boss] start failed; the next caller retries", err));

  return {
    then: (onOk, onFail) => ready().then(onOk, onFail),
  };
}

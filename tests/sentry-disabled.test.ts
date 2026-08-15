/**
 * Acceptance: with SENTRY_DSN unset, the Sentry layer is a no-op and nothing
 * throws — i.e. the app and worker still boot and log to console only.
 *
 * Env vars are set INSIDE the test (before the dynamic imports) because ESM
 * static imports are hoisted above top-level code. Node runs each test file in
 * its own process, so this module state does not leak into the enabled test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

test("SENTRY_DSN unset → initSentry/captureError/flush are safe no-ops", async () => {
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://u:p@localhost:5432/db";
  delete process.env.SENTRY_DSN;

  const { initSentry, captureError, flushSentry } = await import("../src/lib/sentry");
  const Sentry = await import("@sentry/nextjs");

  initSentry("worker");                          // disabled path
  captureError(new Error("boom"), { a: 1 });     // must be a no-op
  await flushSentry();                           // must be a no-op

  // No client was created, so nothing is sent anywhere.
  assert.equal(Sentry.getClient(), undefined);
});

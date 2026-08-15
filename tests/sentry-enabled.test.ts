/**
 * Acceptance: a thrown worker-job error is captured by Sentry WITH a worker tag.
 *
 * We can't reach the real Sentry SaaS from here (that needs a live DSN + network
 * — Not verifiable from repository), so we prove it locally: register an event
 * processor that intercepts the assembled event and drops it (returns null, so
 * nothing is sent), then assert the event carries tags.process === "worker" and
 * the thrown error's message.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

test("SENTRY_DSN set → worker errors are captured with a process=worker tag", async () => {
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://u:p@localhost:5432/db";
  // Syntactically valid DSN; the event processor below drops events so the test
  // never makes a network call.
  process.env.SENTRY_DSN = "https://0123456789abcdef0123456789abcdef@o0.ingest.sentry.io/12345";

  const Sentry = await import("@sentry/nextjs");
  const { initSentry, captureError } = await import("../src/lib/sentry");

  const events: Array<Record<string, any>> = [];
  Sentry.getGlobalScope().addEventProcessor((event: any) => {
    events.push(event);
    return null; // drop locally — never send from a test
  });

  initSentry("worker");
  assert.ok(Sentry.getClient(), "Sentry client should be initialised when DSN is set");

  // The exact path a failing worker job takes: an exception routed to capture.
  captureError(new Error("worker job boom"), { job: "handle-new-lead", leadId: "lead_1" });

  await Sentry.flush(500); // run the event through the processing pipeline

  assert.equal(events.length, 1, "exactly one event should be captured");
  assert.equal(events[0]?.tags?.process, "worker", "event must carry the worker tag");
  assert.match(JSON.stringify(events[0]?.exception ?? {}), /worker job boom/);
});

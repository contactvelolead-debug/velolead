/**
 * templateStatus now has four meanings, and every reader must agree on them.
 * They were conflated once already: a provisioning attempt that FAILED was
 * recorded as "pending", which told the owner to wait for an approval that
 * could never arrive, because nothing had been submitted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  templatesPending,
  TEMPLATE_STATUS_SELF_MANAGED,
  TEMPLATE_STATUS_PROVISION_FAILED,
} from "../src/messaging/whatsapp/waCreds";

const gs = (templateStatus?: unknown) =>
  ({ provider: "gupshup", providerConfig: templateStatus === undefined ? {} : { templateStatus } }) as never;

test("approved sends", () => {
  assert.equal(templatesPending(gs("approved")), false);
});

test("self-managed sends — we cannot poll an account we have no access to", () => {
  assert.equal(templatesPending(gs(TEMPLATE_STATUS_SELF_MANAGED)), false);
});

test("pending defers — Meta really is reviewing something", () => {
  assert.equal(templatesPending(gs("pending")), true);
});

test("a failed provisioning run also defers — there are genuinely no templates", () => {
  assert.equal(templatesPending(gs(TEMPLATE_STATUS_PROVISION_FAILED)), true);
});

test("rejected defers", () => {
  assert.equal(templatesPending(gs("rejected")), true);
});

test("absent does not defer — a manual connect stores no status", () => {
  // Deferring here would strand every org that made its templates by hand
  // before this flow existed. setupStatus warns instead.
  assert.equal(templatesPending(gs()), false);
});

test("the two statuses are distinct — conflating them is the bug", () => {
  assert.notEqual(TEMPLATE_STATUS_PROVISION_FAILED, "pending");
  assert.notEqual(TEMPLATE_STATUS_PROVISION_FAILED, TEMPLATE_STATUS_SELF_MANAGED);
});

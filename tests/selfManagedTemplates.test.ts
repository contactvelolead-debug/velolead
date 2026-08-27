/**
 * A self-serve customer keeps their message templates in their OWN Gupshup
 * account. We have no partner access to read them, so the pipeline must treat
 * "the owner told us they exist" as usable — deferring their leads forever on a
 * status we can never poll would be worse than attempting the send.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { templatesPending, TEMPLATE_STATUS_SELF_MANAGED } from "../src/messaging/whatsapp/waCreds";

const gupshup = (templateStatus?: unknown) =>
  ({
    provider: "gupshup",
    providerConfig: templateStatus === undefined ? {} : { templateStatus },
  }) as never;

test("self-managed templates never defer a lead", () => {
  assert.equal(templatesPending(gupshup(TEMPLATE_STATUS_SELF_MANAGED)), false);
});

test("partner-provisioned templates still gate on approval", () => {
  assert.equal(templatesPending(gupshup("approved")), false);
  assert.equal(templatesPending(gupshup("pending")), true);
  assert.equal(templatesPending(gupshup("rejected")), true);
});

test("an absent status does not defer — a manual connect stores none", () => {
  // Deferring here would strand every lead of an org that created its templates
  // by hand before this flow existed. setupStatus warns instead.
  assert.equal(templatesPending(gupshup()), false);
});

test("a non-Gupshup provider is never gated on Gupshup templates", () => {
  assert.equal(
    templatesPending({ provider: "meta_cloud", providerConfig: { templateStatus: "pending" } } as never),
    false,
  );
});

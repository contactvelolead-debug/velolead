/**
 * The guided connect flow promised one thing and opened another.
 *
 * Step 2 reads "Paste your app name and API key" — those are GUPSHUP's words for
 * GUPSHUP's credentials. Clicking it opened a form whose provider defaulted to
 * "meta_cloud", so the screen then asked for a Phone Number ID and an EAAG…
 * token, and pre-ticked "I use Meta WhatsApp Cloud API directly". Neither field
 * exists in a Gupshup account. An agency following the three steps in order hit
 * a form it could not fill and had no way to know it was on the wrong one.
 *
 * These assertions read the source because the component is a client component
 * and this repo has no DOM test harness — the wiring is what matters, and the
 * wiring is visible here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(
  new URL("../src/app/(dashboard)/settings/channels/WhatsAppConnect.tsx", import.meta.url),
  "utf8",
);

test("the guided step opens the form on Gupshup, the route that sent them there", () => {
  assert.match(
    src, /onEnterDetails=\{\(\) => \{ setFormProvider\("gupshup"\); setView\("form"\); \}\}/,
    "step 2 must preselect Gupshup",
  );
  assert.match(
    src, /onAdvanced=\{\(\)\s+=> \{ setFormProvider\("meta_cloud"\); setView\("warning"\); \}\}/,
    "the Meta Cloud route must preselect Meta Cloud",
  );
  assert.match(src, /defaultProvider=\{formProvider\}/, "and the form must receive it");
});

test("an existing connection's provider still wins over the route", () => {
  // Editing a connected Gupshup org must never reopen as Meta Cloud just because
  // that is the default for a fresh connect.
  assert.match(
    src,
    /connected \? \(connected\.provider === "gupshup" \? "gupshup" : "meta_cloud"\) : defaultProvider,/,
    "stored provider takes precedence when editing",
  );
});

test("step 2's button is an action, not a claim about the reader", () => {
  assert.equal(
    src.includes("I have my details"), false,
    '"I have my details" describes the reader\'s state; the button should say what it does',
  );
  assert.match(src, /Paste them here/);
});

test("the cost of using a live number is stated before the Gupshup button", () => {
  // Gupshup's own guide requires deleting the app account first. An owner who finds
  // that out on Gupshup's site can lose a working number's chats with no warning from us.
  const warning = src.indexOf("Before you start — pick the right number");
  const button  = src.indexOf("Open Gupshup ↗");
  assert.ok(warning !== -1, "missing number warning");
  assert.ok(warning < button, "the warning must come before the Gupshup button");
  assert.match(src, /separate number just for leads/);
  assert.match(src, /erases its chat history/);
  assert.match(src, /plan on the number staying off the app/);
  assert.match(src, /Migrate\s+existing phone number/);
});

test("the Meta Cloud route is hidden while its webhooks cannot work", () => {
  // Without META_APP_SECRET every Meta webhook throws at the signature check, so
  // that number could send but would never hear a reply.
  assert.match(src, /\{showMetaCloud && \(/);
  assert.match(src, /\.filter\(\(p\) => p\.v === "gupshup" \|\| showMetaOption\)/);
  for (const page of ["settings/channels/page.tsx", "agency/client/[orgId]/settings/page.tsx"]) {
    const p = readFileSync(new URL(`../src/app/(dashboard)/${page}`, import.meta.url), "utf8");
    assert.match(p, /metaCloudAvailable=\{Boolean\(env\.META_APP_SECRET\)\}/, page);
  }
});

test("a Gupshup number being edited skips the Meta number warning", () => {
  assert.match(src, /onEdit=\{openManualForm\}/);
  assert.match(src, /connected \? connected\.provider !== "gupshup" : metaCloudAvailable/);
});

test("the screens no longer make the promises that turned out false", () => {
  const billing = readFileSync(new URL("../src/app/(dashboard)/billing/page.tsx", import.meta.url), "utf8");
  const leads   = readFileSync(new URL("../src/app/(dashboard)/leads/page.tsx", import.meta.url), "utf8");
  assert.equal(src.includes("Nothing here needs Meta approval"), false);
  assert.equal(src.includes("Keep my existing number"), false);
  assert.equal(/24&nbsp;hours is free/.test(src), false);
  assert.equal(/messaging you is free/.test(billing), false);
  assert.match(src, /first 1,000/);
  assert.match(billing, /first 1,000/);
  assert.match(leads, /!hasLiveSource && env\.META_APP_ID && \(/, "the Facebook card needs its app configured");
  assert.equal(leads.includes("under 3 minutes"), false);
});

test("each step says which site it happens on", () => {
  // Three steps that all look alike read as three choices. The founder read his
  // own screen that way, so the labels are load-bearing, not decoration.
  for (const where of [
    'where="On Gupshup\'s website"',
    'where="Here, in Velolead"',
  ]) {
    assert.ok(src.includes(where), `missing step location: ${where}`);
  }
  assert.match(src, /Three steps, in this order/);
  assert.match(src, /Not three choices/);
});

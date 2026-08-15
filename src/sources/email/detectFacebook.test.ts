/**
 * Unit tests for the Facebook Lead Ads email detector.
 * Pure function — no DB, no env, no network. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectFacebook } from "./detectFacebook";

test("forwarded FB lead (from = owner's gmail) is detected via body, meta populated", () => {
  const result = detectFacebook({
    from: "Rahul Sharma <rahul.sharma@gmail.com>", // owner auto-forwarded it
    subject: "Fwd: You have a new lead",
    text: [
      "---------- Forwarded message ----------",
      "From: Facebook <notification@facebookmail.com>",
      "",
      "You have a new lead from SunPower Solar",
      "Page: SunPower Solar",
      "Form name: Rooftop Solar Enquiry",
      "Campaign: Monsoon Offer 2026",
      "Ad: Save 40% Carousel",
      "View the lead at https://business.facebook.com/leadgen",
    ].join("\n"),
    html: null,
  });

  assert.equal(result.isFacebook, true);
  assert.ok(result.meta);
  assert.equal(result.meta?.pageName, "SunPower Solar");
  assert.equal(result.meta?.formName, "Rooftop Solar Enquiry");
  assert.equal(result.meta?.campaignName, "Monsoon Offer 2026");
  assert.equal(result.meta?.adName, "Save 40% Carousel");
});

test("detects Facebook from HTML body when text is absent", () => {
  const result = detectFacebook({
    from: "owner@business.in",
    subject: "Fwd: New enquiry",
    text: null,
    html: '<div>You have a new lead</div><a href="https://www.facebookmail.com/x">view</a>',
  });

  assert.equal(result.isFacebook, true);
  assert.ok(result.meta);
});

test("99acres lead email is NOT detected as Facebook, meta null", () => {
  const result = detectFacebook({
    from: "99acres <alerts@99acres.com>",
    subject: "New response on your property listing",
    text: "Buyer Name: Amit\nPhone: +91 98765 43210\nProperty: 2BHK in Pune\nRegards, 99acres Team",
    html: null,
  });

  assert.equal(result.isFacebook, false);
  assert.equal(result.meta, null);
});

test("empty input is not Facebook and does not throw", () => {
  assert.deepEqual(detectFacebook({}), { isFacebook: false, meta: null });
  assert.deepEqual(
    detectFacebook({ from: null, subject: null, text: null, html: null }),
    { isFacebook: false, meta: null },
  );
});

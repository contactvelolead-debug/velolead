/**
 * The dashboard is read by business owners and by agency staff, not by us.
 *
 * It used to tell them to "set its environment variables" before they could send
 * a test message — an instruction only a developer with shell access could act
 * on, on a page where nothing they could click would ever satisfy it. The same
 * page printed VELOLEAD's own WhatsApp phone-number id, owner number and API key
 * as if they were the customer's settings, under a "system default" card for a
 * number resolveWaTransport refuses to use in production at all.
 *
 * This test reads the rendered strings of every dashboard file and fails on that
 * vocabulary coming back. It deliberately ignores comments: explaining WHY in the
 * source is how the rest of this codebase works.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const UI_ROOT = new URL("../src/app/(dashboard)/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(tsx|ts)$/.test(name) ? [full] : [];
  });
}

/** Source with every comment blanked out, so only real copy is examined. */
function withoutComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/** Words a customer cannot act on, and what to say instead. */
const BANNED: Array<{ re: RegExp; instead: string }> = [
  { re: /environment variable/i, instead: "name the button or field they should use" },
  { re: /\benv var\b/i,          instead: "name the button or field they should use" },
  { re: /check your configuration/i, instead: "say which setting to check, and where" },
  { re: /contact the developer|ask your developer/i, instead: "tell them what to do themselves" },
];

test("no dashboard screen asks a customer to do a developer's job", () => {
  const offences: string[] = [];

  for (const file of files(UI_ROOT)) {
    const src = withoutComments(readFileSync(file, "utf8"));
    for (const { re, instead } of BANNED) {
      const hit = src.match(re);
      if (hit) {
        const line = src.slice(0, hit.index).split("\n").length;
        offences.push(`${file.split("(dashboard)")[1]}:${line} — "${hit[0]}" (${instead})`);
      }
    }
  }

  assert.deepEqual(offences, [], `developer-facing copy is shown to customers:\n${offences.join("\n")}`);
});

test("the test-send box tells the reader what to do when it is disabled", () => {
  const testChannel = readFileSync(new URL("../src/app/(dashboard)/settings/channels/TestChannel.tsx", import.meta.url), "utf8");
  assert.match(testChannel, /disabledHint\?: string;/, "call sites must be able to name the next step");
  assert.match(testChannel, /\{disabledHint \?\? "/, "and there must be a human fallback");

  // Both places an agency or owner meets it pass their own sentence.
  for (const rel of [
    "../src/app/(dashboard)/settings/channels/page.tsx",
    "../src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx",
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    src.split("<TestChannel").slice(1).forEach((part, i) => {
      assert.match(part.slice(0, 500), /disabledHint=/, `${rel}: TestChannel #${i + 1} has no hint`);
    });
  }
});

test("our own WhatsApp credentials are not shown on a customer's settings page", () => {
  const src = readFileSync(new URL("../src/app/(dashboard)/settings/channels/page.tsx", import.meta.url), "utf8");

  // resolveWaTransport returns null for the env number in production, so the card
  // describing it must not render there.
  assert.match(src, /const showSystemDefault = process\.env\.NODE_ENV !== "production";/);
  assert.match(src, /\{showSystemDefault && \(/, "the env-credentials card must be behind that flag");

  // Only RENDERED values matter — reading the same env to compute a boolean
  // status is fine, and is what waConfigured does a few lines above.
  const devCardStart = src.indexOf("{showSystemDefault && (");
  const rendered = Array.from(src.matchAll(/<ReadOnlyField[^/]*?value=\{(env\.[A-Z_]+)\}/g));
  assert.ok(rendered.length > 0, "the assertion below would pass vacuously");

  for (const m of rendered) {
    const name = m[1];
    if (name === "env.RESEND_FROM_EMAIL") continue; // the address alerts come FROM — not a secret
    assert.equal(
      m.index! > devCardStart, true,
      `${name} is rendered to customers, outside the development-only card`,
    );
  }
  assert.equal(
    rendered.some((m) => m[1] === "env.RESEND_API_KEY"), false,
    "our Resend key is not the customer's to see",
  );
});

/**
 * A new account's first screen was four charts each saying it had no data, under
 * a header promising "how your leads performed over the last 30 days", with two
 * full-card warnings stacked above them and a nav wrapped onto two ragged rows.
 * Everything on it was accurate and the whole thing read as a broken product —
 * which matters, because this is the screen an agency is shown first.
 */
test("a brand-new account is told what to do, not four times that it has nothing", () => {
  const page = readFileSync(new URL("../src/app/(dashboard)/insights/page.tsx", import.meta.url), "utf8");
  assert.match(page, /const firstRun = stats30\.leadCount === 0 && setup\.missing > 0;/);
  assert.match(page, /if \(firstRun\) \{/, "the empty charts must be replaced, not decorated");
  assert.match(page, /getClientSetupChecklist\(orgId, undefined, "self"\)/,
    "it must reuse the same six checks the agency sees, so they cannot disagree");
  assert.match(page, /Set up \u2192|Set up →/, "each unfinished item links to where it is done");
});

test("the nav fits one row, and Billing is still reachable", () => {
  const layout = readFileSync(new URL("../src/app/(dashboard)/layout.tsx", import.meta.url), "utf8");

  assert.match(layout, /<NavLinks primary=\{NAV_LINKS\} more=\{NAV_MORE\} \/>/);

  // Every URL-dependent thing in this layout must read the LIVE pathname. The
  // layout is shared by every dashboard page, so a soft navigation re-renders
  // only the page below it and leaves the layout holding the pathname it first
  // rendered under. Computing the active link on the server lit "Dashboard"
  // while the reader was on Sources, for the rest of the session.
  assert.equal(
    /const active = pathname ===/.test(layout), false,
    "the active link cannot be decided from the server pathname",
  );
  const links = readFileSync(new URL("../src/app/(dashboard)/NavLinks.tsx", import.meta.url), "utf8");
  assert.match(links, /^"use client";/);
  assert.match(links, /const pathname = usePathname\(\);/);
  assert.match(links, /aria-current=\{isActive\(href\) \? "page" : undefined\}/);

  // The trial countdown is redundant on /billing, and that rule had the same bug.
  assert.match(layout, /hideOn: "\/billing",/);
  const bar = readFileSync(new URL("../src/app/(dashboard)/NoticeBar.tsx", import.meta.url), "utf8");
  assert.match(bar, /n\.hideOn && \(pathname === n\.hideOn/);

  // Billing disappeared once before, in the horizontally-scrolling version — a
  // customer who cannot reach Billing cannot subscribe.
  const more = layout.slice(layout.indexOf("const NAV_MORE"), layout.indexOf("] as const;", layout.indexOf("const NAV_MORE")));
  assert.match(more, /href: "\/billing"/, "Billing must be in the overflow menu");

  const menu = readFileSync(new URL("../src/app/(dashboard)/NavMore.tsx", import.meta.url), "utf8");
  assert.match(menu, /e\.key === "Escape"/, "a menu must be dismissable");
  assert.match(menu, /useEffect\(\(\) => \{ setOpen\(false\); \}, \[pathname\]\);/,
    "client-side navigation never unmounts this, so it must close itself");
});

/**
 * Several surfaces take a colour as a STRING, where Tailwind cannot reach them:
 * Clerk's appearance on sign-in and sign-up, Razorpay's checkout theme, and the
 * OpenGraph image (satori, no stylesheet). Each had the brand hex typed inline,
 * so the theme change left a teal sign-in page in front of a violet dashboard —
 * on the first screen an agency ever sees.
 */
test("nothing types the brand hex inline where Tailwind cannot keep it in step", () => {
  const OLD_BRAND = /#0F766E|#14B8A6|#0D5C56/i;
  const offences: string[] = [];

  const roots = [join(process.cwd(), "src")];
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return walk(full);
      // .svg included deliberately: the favicon kept the old teal through a
      // whole release because this walk only looked at code files.
      return /\.(tsx|ts|css|svg)$/.test(name) ? [full] : [];
    });

  for (const root of roots) {
    for (const file of walk(root)) {
      const src = readFileSync(file, "utf8");
      if (OLD_BRAND.test(src)) offences.push(file.replace(process.cwd(), ""));
    }
  }
  assert.deepEqual(offences, [], `the previous brand colour survives in:\n${offences.join("\n")}`);
});

test("the string-taking surfaces import the palette instead of repeating it", () => {
  for (const rel of [
    "../src/app/sign-in/[[...sign-in]]/page.tsx",
    "../src/app/sign-up/[[...sign-up]]/page.tsx",
    "../src/app/(dashboard)/billing/CheckoutButton.tsx",
    "../src/app/opengraph-image.tsx",
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.match(src, /from "@\/lib\/brandColors"/, `${rel} must import the palette`);
  }

  // global-error renders when the root layout itself has failed, so it cannot
  // rely on an import resolving — its inline hex is deliberate and annotated.
  const ge = readFileSync(new URL("../src/app/global-error.tsx", import.meta.url), "utf8");
  assert.match(ge, /brandColors\.BRAND — inlined/, "the one exception must say why it is one");
});

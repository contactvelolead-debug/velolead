# NOTED, NOT FIXED

Things noticed while doing the launch pass that were **not** on the task list.
Ordered by what would hurt a customer soonest. Struck-through entries have since
been fixed; the note is kept so the reasoning stays findable.

---

### ~~1. `STOP` does not recognise the spelled-out "do not …" forms~~ — FIXED 2026-09-09

`src/core/leads/optOut.ts`. Matching is now split in two: phrases that can only
mean stop are matched as a prefix (with an optional "please/pls/kripya", and
across the verbs people actually use — message, contact, call, send, text,
whatsapp, disturb), while `cancel` and `block` count only as a WHOLE message.

That second half was **not** in the original note and is the more dangerous
direction: as prefixes they matched "cancel my appointment" and "block 5 mein
flat hai" — a booking action and an Indian property buyer describing what they
want — and suppressed both leads permanently, with nothing shown to the owner.

Assertions flipped and extended in `tests/sellPath.ownerControlAndBooking.test.ts`
("B4: STOP is recognised…" and a new "B4: 'cancel' and 'block' opt out only as
the WHOLE message").

---

### ~~2. The website widget still shows "Thank you!" for a lead it dropped~~ — FIXED 2026-09-09

`src/app/api/widget/[ingestKey]/route.ts`. The submit handler branches on
`r.ok` instead of on the promise resolving. A 401, 422, 429 or 500 now shows an
error (429 gets its own "wait a moment" copy), keeps what the visitor typed on
screen, and re-enables the button so they can send again. Only a 2xx clears the
form.

Locked in by "the widget never claims success on a non-2xx" in
`tests/widgetKey.test.ts`, which reads the served script and asserts the
thank-you sits inside the `r.ok` branch.

---

### 3. `render.yaml` is missing ten environment variables production needs

Verified absent from the `envVars` block:

```
META_APP_ID  META_APP_SECRET  META_VERIFY_TOKEN
RAZORPAY_KEY_ID  RAZORPAY_KEY_SECRET  RAZORPAY_WEBHOOK_SECRET
RAZORPAY_PLAN_*  (16 keys, none present)
GUPSHUP_PARTNER_EMAIL  GUPSHUP_PARTNER_PASSWORD
OWNER_WHATSAPP_NUMBER
```

`META_APP_SECRET` matters most: `verifySignature` **throws** when it is unset, so
the WhatsApp reply webhook 500s on every delivery and no lead reply is ever
processed. The full checklist is in `LAUNCH_READY.md` §A4 — this note is only
that the yaml itself does not list them.

---

### 4. The contact page still ships literal placeholders

`src/app/(legal)/contact/page.tsx:13-18`

```
legalName: "[Registered business name]"
address:   "[Registered address, city, state, PIN]"
phone:     "[+91 XXXXX XXXXX]"
grievance: "[Name of grievance officer]"
```

The file's own header says Razorpay will not activate a live account without
these, and the DPDP Act expects a named grievance officer. Content, not code.

---

### 5. The Clerk advisory needs a MAJOR upgrade, and is not reachable here

The brief described the fix as non-breaking. It is not: `@clerk/nextjs` 5.7.6 is
inside the affected range `4.24.3 – 6.12.1`, so the fix is v6.12.1+ — a major
version of the auth layer. `npm audit fix` declined it for that reason.

It also does not appear to be reachable in this app. The advisory is an
authorization bypass "when combining organization, billing, or reverification
checks", i.e. in Clerk's own `auth().has()` / `.protect()` authorization
helpers. This app imports only `ClerkProvider`, `SignIn`, `SignUp`, `UserButton`,
`auth()`, `currentUser()` and `clerkMiddleware`, and never calls `has()`,
`protect()`, or any organization/billing/reverification API — org scoping is done
in our own database. Full detail and evidence in `LAUNCH_READY.md` §A3.

Left alone deliberately: a major auth upgrade is not something to do on launch
day against an advisory the code does not reach.

---

### 6. Nine high-severity advisories remain, all needing major upgrades

`next` + `postcss` → `next@16` (major). `@sentry/nextjs` + `rollup` →
`@sentry/nextjs@10` (major). `js-cookie` and the four `@clerk/*` entries clear
only with the Clerk v6 bump above. None is fixable inside the current major
versions. Each deserves its own ticket and its own regression run.

---

### 7. The per-lead page shows a curated history, not the raw event log

`src/app/(dashboard)/leads/[leadId]/page.tsx`

Every pipeline step **does** write an Event row — asserted in
`tests/sellPath.agencyIsolation.test.ts` ("B7: every pipeline step writes an
Event…"). But the lead page renders the conversation, the AI's classification
reason, follow-up step states, the appointment and the contact-issue notice — not
the event list itself. "What happened to Tuesday's enquiry" is answerable from
the database; it is only partly answerable from the screen. See §B7 in
`LAUNCH_READY.md`.

---

### 8. `package-lock.json` moved during `npm audit fix`

Transitive build tooling only — esbuild platform binaries, `axios`,
`brace-expansion`, `browserslist`. `package.json` is unchanged, no direct
dependency version moved, and typecheck, 305 tests and `npm run build` all pass
after it. Recorded because it is a lockfile change nobody asked for.

Also worth knowing: `npm audit fix --only=prod` **pruned devDependencies**,
which removed `typescript` from `node_modules` and made `npx tsc` silently
install the wrong package. Fixed by re-running `npm install`. Do not use
`--only=prod` in this repo.

# NOTED, NOT FIXED

Things noticed while doing the launch pass that were **not** on the task list.
Nothing here was changed. Ordered by what would hurt a customer soonest.

---

### 1. `STOP` does not recognise the spelled-out "do not …" forms

`src/core/leads/optOut.ts:16-17`

```
isStopMessage("don't message")   → true
isStopMessage("dont message")    → true
isStopMessage("do not message")  → FALSE
isStopMessage("do not contact me") → FALSE
```

The pattern has `do ?n'?t message`, which covers the contracted forms only. A
lead who types "do not message me" is not opted out, and the next follow-up goes
to someone who asked us to stop. That is the exact outcome the opt-out list
exists to prevent, and blocks are what degrade a WhatsApp number's quality
rating.

Not fixed because it is not on the task list. The limit is now **asserted** in
`tests/sellPath.ownerControlAndBooking.test.ts` ("B4: STOP is recognised…") so it
is visible rather than assumed; flip those two assertions when it is fixed.

---

### 2. The website widget still shows "Thank you!" for a lead it dropped

`src/app/api/widget/[ingestKey]/route.ts:76-78`

```js
}).then(function(r){return r.json()}).then(function(){
  msg.textContent="Thank you! We'll be in touch shortly.";
```

`.catch` only fires on a network error. A 401 (rotated ingest key), 422, 429 or
500 all return JSON, parse cleanly, and take the **success** branch. The end
customer is told they will be contacted, the form resets, and the lead is gone.

This was raised in the first audit and is still open. One line: check `r.ok`
before the success branch.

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

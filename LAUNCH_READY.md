# LAUNCH READY — Part A finish + Part B sell-path proof

6 Sep 2026. Every number and every quoted block below came from running the
command shown.

**Headline:** Part A is done — the migration is applied and verified against the
live database, the work is committed and pushed in six logical commits, and the
build is green. Part B is proven, with two claims that need correcting before
they are said to an agency again.

---

# PART A

## A1 — pending migration applied to the live database ✅

**Confirmed additive before running**, as asked:

```
$ grep -oiE "ALTER TABLE|ADD COLUMN|CREATE UNIQUE INDEX|DROP|ALTER COLUMN|NOT NULL|DEFAULT|UPDATE |DELETE " \
    prisma/migrations/20260906_add_pending_subscription/migration.sql | sort | uniq -c
      4 ADD COLUMN
      4 ALTER TABLE
      1 CREATE UNIQUE INDEX
```

Four nullable `ADD COLUMN`s and one unique index on a nullable column. No `DROP`,
no `NOT NULL`, no `DEFAULT`, no data modification.

```
$ npx prisma db execute --schema prisma/schema.prisma \
    --file prisma/migrations/20260906_add_pending_subscription/migration.sql
Script executed successfully.

$ npx prisma migrate resolve --applied 20260906_add_pending_subscription
Datasource "db": PostgreSQL database "postgres", schema "public"
  at "aws-1-ap-northeast-2.pooler.supabase.com:5432"
Migration 20260906_add_pending_subscription marked as applied.

$ npx prisma generate
✔ Generated Prisma Client (v5.22.0) in 351ms
```

**Proof the columns and index exist**, queried from `information_schema` /
`pg_indexes` / `_prisma_migrations` on the live database:

```
COLUMNS ON Subscription:
  orphanedRazorpaySubId    text                         nullable=YES
  pendingPlanKey           text                         nullable=YES
  pendingRazorpaySubId     text                         nullable=YES
  pendingStartedAt         timestamp without time zone  nullable=YES
  → 4 of 4 present

UNIQUE INDEX:
  Subscription_pendingRazorpaySubId_key
  CREATE UNIQUE INDEX "Subscription_pendingRazorpaySubId_key"
    ON public."Subscription" USING btree ("pendingRazorpaySubId")

MIGRATION HISTORY:
  20260906_add_pending_subscription  finished_at=2026-09-06T05:59:16.785Z
```

Checkout can no longer throw on a missing column.

## A2 — committed and pushed ✅

`npx tsc --noEmit` clean and `npm test` 237/237 before committing.
`FIX_PROMPT.md` and `LAUNCH_PROMPT.md` removed; `FIXES_APPLIED.md` kept.

Six logical commits, not one:

```
a46498d docs: record what the two audits changed, with the evidence
37f434d ci: typecheck, fast tests and a dependency audit on every push
4184e5e test: split the DB-backed tier out of the fast suite
0c4bf64 test: four tests were testing a copy of the code, not the code
820e633 fix(billing): never swallow a failed cancellation again
5463e08 fix(billing): a plan change must not cost a customer the plan they still pay for

$ git push origin main
   92cc485..a46498d  main -> main
```

## A3 — Clerk security upgrade ⚠️ TWO CORRECTIONS

**The brief's premise is wrong on both counts, and I did not force the upgrade.**

### The fix is NOT non-breaking

```
$ npm audit fix          # ran; declined the Clerk bump
$ npm ls @clerk/nextjs
velolead@0.1.0
`-- @clerk/nextjs@5.7.6

affected range: 4.24.3-snapshot.3bbf63f - 6.12.1-snapshot.v20250303105446
```

5.7.6 is inside that range, so the fix is **@clerk/nextjs 6.12.1+** — a major
version of the authentication layer. `npm audit fix` refused it without
`--force` for exactly that reason. npm's `fixAvailable: true` means "a fix
exists", not "a fix is non-breaking".

### The advisory does not appear to be reachable in this app

GHSA-w24r-5266-9c3c is an authorization bypass *"when combining organization,
billing, or reverification checks"* — i.e. in Clerk's own `auth().has()` /
`auth.protect()` helpers. Every Clerk import in this codebase:

```
{ ClerkProvider } from "@clerk/nextjs"
{ SignIn }        from "@clerk/nextjs"
{ SignUp }        from "@clerk/nextjs"
{ UserButton }    from "@clerk/nextjs"
{ auth }          from "@clerk/nextjs/server"
{ auth, currentUser as clerkCurrentUser } from "@clerk/nextjs/server"
{ clerkMiddleware } from "@clerk/nextjs/server"
```

No `has()`, no `.protect()`, no `useOrganization`, no Clerk billing, no
reverification — grep across `src/` returns nothing. Org scoping is done entirely
in our own database (`requireOrg` / `requireManagedOrg` against
`Organization`/`User`). Clerk is used for **authentication only**.

**I was wrong to call this a launch blocker in `FIXES_APPLIED.md`.** I named it
from the package and the advisory title without checking whether the vulnerable
API is called. It is a real advisory in the tree, worth scheduling, but it is not
an exploitable path in this application and it is not worth a major auth upgrade
on launch day.

### What I did apply

`npm audit fix` on the non-Clerk findings. `package.json` unchanged; only
transitive build tooling moved (esbuild binaries, `axios`, `brace-expansion`,
`browserslist`).

```
before: 39 vulnerabilities (2 low, 22 moderate, 15 high, 0 critical)
after:  32 vulnerabilities (1 low, 22 moderate,  9 high, 0 critical)

$ npm audit --audit-level=high
32 vulnerabilities (1 low, 22 moderate, 9 high)      # exit 1
```

The 9 remaining highs all need major upgrades: 4 × `@clerk/*` (v6),
`next` + `postcss` (`next@16`), `@sentry/nextjs` + `rollup` (v10), `js-cookie`
(via Clerk). See `NOTED_NOT_FIXED.md` §6.

### Proof auth still works

```
$ npx tsc --noEmit          → CLEAN
$ npm test                  → 305 tests, 305 pass, 0 fail
$ npm run build             → ✓ Compiled successfully · 43/43 static pages
```

Protected routes, unauthenticated, against a running dev server:

```
/leads           HTTP 307  ->  http://localhost:3000/sign-in
/dashboard       HTTP 307  ->  http://localhost:3000/sign-in
/billing         HTTP 307  ->  http://localhost:3000/sign-in
/settings/org    HTTP 307  ->  http://localhost:3000/sign-in
/agency          HTTP 307  ->  http://localhost:3000/sign-in

public routes (must NOT redirect):
/sign-in         HTTP 200
/privacy         HTTP 200
/api/health      HTTP 200
```

**I could not exercise a real sign-in** — that needs a live Clerk session and a
human at a browser. The owner must confirm, in this order:

1. Open the deployed URL → click **Sign up** → complete Clerk's flow with a real
   email. Expect: landing on `/onboarding`, not an error.
2. Check the database: one `Organization` row and one `User` row with
   `role = ADMIN` and `trialEndsAt` ≈ 10 days out.
3. Sign out → visit `/leads` directly. Expect: redirect to `/sign-in`.
4. Sign back in. Expect: `/leads` renders and shows the same org.
5. From **Team**, invite a second email; sign up as that email in a private
   window. Expect: it joins the SAME org as `SALESPERSON`, not a new org.

If step 1 or 4 fails, the Clerk keys are wrong for the deployed domain — not the
dependency bump.

## A4 — production environment checklist (report only, nothing changed)

Derived from `src/lib/env.ts` and `render.yaml`. **No values invented, no secrets
printed.**

### REQUIRED — the server refuses to boot without these

| Variable | Why it is fatal |
|---|---|
| `DATABASE_URL` | `z.string().url()` with no default — `env.ts` fails to parse |
| `DIRECT_URL` | read by `prisma/schema.prisma` for migrations |
| `TOKEN_ENCRYPTION_KEY` | fatal if all-zeros or not 64 hex chars. Decrypts **every** customer's WhatsApp token — leaking it is a breach of every tenant at once |
| `REPORT_SECRET` | fatal if the dev default or under 24 chars — shareable report tokens could be forged |
| `NEXT_PUBLIC_APP_URL` | fatal if it contains `localhost` — it builds every intake, webhook and report URL shown to customers |
| `ALLOW_CROSS_ORG_INBOUND_FALLBACK` | **must stay UNSET.** Fatal in production if on: an inbound reply with an unrecognised business number could attach to the WRONG tenant |

### EFFECTIVELY REQUIRED — boots, but a core feature is dead

| Variable | What silently breaks |
|---|---|
| `ANTHROPIC_API_KEY` | **Fails invisibly.** Without it the classifier defaults every lead to *warm*, so nothing is ever HOT, **no owner alert ever fires**, and no lead is screened or booked. Leads still arrive and get auto-replies, so the product looks alive |
| `CLERK_SECRET_KEY` + `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | authentication does not work |
| `META_APP_SECRET` | `verifySignature` **throws** — the WhatsApp reply webhook 500s on every delivery and no lead reply is processed. **Missing from `render.yaml`** |
| `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` | checkout and cancellation fail. **Missing from `render.yaml`** |
| `RAZORPAY_WEBHOOK_SECRET` | every billing webhook is rejected — nobody's payment ever activates. **Missing from `render.yaml`** |
| `RAZORPAY_PLAN_<SLUG>_<CYCLE>` | a tier with no id shows "contact sales" and cannot be bought. Needed: `STARTER`, `GROWTH`, `SCALE`, `AGENCY5/10/15/25/40` × `MONTHLY`/`YEARLY`. **All 16 missing from `render.yaml`** |
| `INBOUND_REPLY_SECRET` | the email-to-lead and email-reply webhooks reject **all** requests (fail closed) |

### OPTIONAL — degrades one named feature

| Variable | Feature lost if unset |
|---|---|
| `SENTRY_DSN` | errors go to console only; no alerting |
| `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` | grouping/labels in Sentry |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | owner-alert email fallback and team-invite emails |
| `SALESPERSON_ALERT_EMAIL` | last-resort alert address when an org has no admin email |
| `OWNER_WHATSAPP_NUMBER` | last-resort owner number. Per-org `config.ownerWhatsappNumber` is preferred. **Missing from `render.yaml`** |
| `META_APP_ID`, `META_VERIFY_TOKEN` | Facebook OAuth page-connect and Meta webhook verification. **Missing from `render.yaml`** |
| `GUPSHUP_PARTNER_EMAIL`, `GUPSHUP_PARTNER_PASSWORD` | the 1-click WhatsApp button is hidden; orgs use the manual paste form. **Missing from `render.yaml`** |
| `GUPSHUP_PARTNER_API_BASE` | defaults to `https://partner.gupshup.io/partner` |
| `INBOUND_EMAIL_DOMAIN` | defaults to `inbound.velolead.in` |
| `WORKER_TEAM_SIZE` | defaults to 15 |
| `WHATSAPP_TEMPLATE_LANGUAGE` | defaults to `en` |

### MUST NOT be set in production

`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` — a dev-only shared number.
`resolveWaTransport` refuses them in production (proven in
`tests/sellPath.spendAndSending.test.ts`), and `env.ts` warns if they are set.

### Also required outside the env

- `render.yaml:78` — web service is `plan: free`, which **sleeps**. Must become `starter`.
- `render.yaml:141-176` — the **worker service is entirely commented out**. Nothing processes a lead until it is deployed.
- An external uptime monitor pointed at `/api/health/worker`, or the heartbeat is written and never read.

---

# PART B — sell-path proof

**PROVEN** = a test imports and drives real production code.
**PROVEN [source]** = the guarantee is about ordering *inside* one function
(persist-before-enqueue, gate-before-spend) and cannot be observed from outside
without a live database, so it is asserted against the real module's source.
Marked separately so nobody mistakes it for behavioural proof.

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| **B1** | All 5 sources persist before fallible work, with an Event row | **PROVEN** | `sellPath.leadNeverDropped.test.ts` — one test each for website form, Google Ads, IndiaMART, email-to-lead, click-to-WhatsApp |
| B1 | Lead + INGESTED commit **before** the job is enqueued | **PROVEN [source]** | same file: *"the Lead row and its INGESTED event commit BEFORE the job is enqueued"* |
| B1 | Templates-pending lead is held, retried, bounded | **PROVEN** | *"…gives up at a bounded ceiling"* — ceiling exists, is compared, writes `templates_not_approved` |
| B1 | Duplicate provider id → no second lead; unqueued duplicate **recovered** | **PROVEN** | `ingestRecovery.test.ts` drives the real `ensureQueued` with fakes (6 tests) |
| B1 | Enqueue failure → webhook non-2xx so the provider redelivers | **PROVEN [source]** | *"saveReply rethrows"*, plus `addOptOut` rethrows on a failed STOP |
| **B2** | `resolveWaTransport` refuses the env fallback in production | **PROVEN** | `sellPath.spendAndSending.test.ts` — called with `NODE_ENV=production`, returns `null` |
| B2 | Self-managed Gupshup sends a real template **UUID**, not a name | **PROVEN** | `gupshupProvider.test.ts` — *"a NAME with no known id is refused, not posted as an id"* |
| B2 | No LLM on the under-60-second path | **PROVEN [source]** | *"first contact makes no LLM call"* — `handleNewLead.ts` imports nothing from `src/ai` |
| **B3** | Classify → alert **only on HOT** → AI reply | **PROVEN [source]** | *"the owner is alerted ONLY on HOT"* |
| B3 | A failed owner alert does **not** stop the lead's reply | **PROVEN [source]** | *"a failed owner alert does NOT stop the lead's reply"* — alert is caught, reply runs after, retry on its own lane |
| B3 | Rapid-fire messages → one reply | **PROVEN** | *"rapid-fire messages collapse into ONE qualification"* — `singletonKey` + `singletonNextSlot` |
| B3 | The AI never invents a price | **PROVEN** | empty catalog yields no numeral; a seeded catalog yields **only** the owner's `priceText`, verbatim |
| B3 | Service-area guard | **PROVEN** | prompt asserts *"STOP qualifying them"* and *"NEVER agree that you cover a city… not stated above"*; classifier marks out-of-area COLD |
| **B4** | won / lost / called / snooze / cancel update the right lead | **PROVEN** | `sellPath.ownerControlAndBooking.test.ts` — 12 command forms; write is `updateMany({ id, orgId })` |
| B4 | `wo bhai kal aa jao` is **relayed**, not swallowed | **PROVEN** | same file + `auditRegression.test.ts` |
| B4 | Nudges repeat, respect quiet hours, stop on a booking, log FAILED | **PROVEN** | quiet-hours behavioural; pause-on-appointment, handled-status stop and the `owner_nudge` FAILED event asserted in source |
| B4 | `STOP` creates a per-org opt-out honoured before every send | **PARTLY TRUE** | Per-org scoping and all 6 send paths **PROVEN**. **But** `"do not message"` is not recognised — see below and `NOTED_NOT_FIXED.md` §1 |
| **B5** | The AI books only owner-authorised slots | **PROVEN** | every offered slot falls inside the configured window; disabled/no-windows offers nothing |
| B5 | Two leads cannot double-book past `maxPerSlot` | **PROVEN** + **[source]** | `maxPerSlot` roll-forward behavioural; the per-slot advisory lock + re-count-inside-the-lock asserted in source. `cronLock.test.ts` proves the same lock primitive under real contention |
| B5 | The confirmation is a fixed string | **PROVEN [source]** | `buildConfirmationMessage(name, label, language)` — no model in the signature, no LLM call in the file |
| B5 | Reminders degrade quietly when the template is unapproved | **PROVEN** | `bookingTemplatesApproved` false for a pending booking template, true for non-Gupshup; the skip logs and returns |
| **B6** | Agency admin configures a client without leaving their login | **PROVEN** | `requireManagedOrg.test.ts` (8 tests) + `sellPath.agencyIsolation.test.ts` |
| B6 | Every write lands on the **client** org | **PROVEN** | `resolveManagedTarget` returns the id from the **matched DB row**, never the caller's input |
| B6 | Client data never visible to another client — **on read paths** | **PROVEN** | analytics SQL all carry `WHERE "orgId" = ${orgId}`; `leadRepo` uses `findFirst` + orgId; contact issues, lead page, follow-ups, appointments all org-scoped; agency pages go through `requireAgencyAccess`, which looks the client up as a child of **this** agency |
| B6 | Another agency's client id in a URL or form is rejected | **PROVEN** | `matchedChildId: null` → `forbidden`, and the rejected result carries no org id forward |
| B6 | Lead allowance is **pooled** across the agency's clients | **PROVEN** | `billingScope.test.ts` — *"AGENCY pools itself plus every client"*, *"CLIENT bills via its agency and shares the agency's pool"* |
| B6 | Client-slot and seat caps survive two simultaneous requests | **PROVEN [source]** + **PARTLY** | Both paths take `pg_advisory_xact_lock` on `QUOTA_LOCK_NAMESPACE` + `orgQuotaLockKey`, and `cronLock.test.ts` proves that primitive single-fires under real contention. **`quotaLock.test.ts` itself only asserts key derivation** — no test drives two concurrent `createInvite`/`POST /api/agency/clients` calls |
| B6 | A client's callback URL is the **client's** ingest key | **PROVEN** | `inboundCallbackUrl` behavioural; the settings page reads the key for the **verified** client id and builds both URLs from it |
| **B7** | The per-lead event log answers "what happened" | **PARTLY TRUE** | Every step **does** write an Event — proven for 9 step types. **But** the lead page renders a curated view (conversation, classification reason, follow-up states, appointment, contact issue), not the event list. Answerable from the database, only partly from the screen |
| B7 | CSV export: own org, managed client, refuses an unmanaged org | **PROVEN [source]** | the query-string id goes to `requireManagedOrg`, the query is built from the **resolved** orgId, `ManagedOrgAccessError` → 403 |
| B7 | Report links work and cannot be replayed to another org | **PROVEN** | round-trips; editing the org id into the payload invalidates the signature; garbage and empty signatures rejected; the page reads orgId **out of the verified token** |
| **B8** | No markup on messaging | **PROVEN** | no billing file prices messaging; the meter is `db.lead.count`, never `message.count` |
| B8 | Over the cap → outreach paused, **zero spend**, lead still captured | **PROVEN [source]** | the cap gate precedes `channel.send` in `handleNewLead`, precedes `classifyLead` in `qualifyLead`, and precedes `screenInboundMessage` in `screenInbound`; a `FAIR_USE_CAP_REACHED` event is written |
| B8 | Trial org gets Starter entitlements, not billing-blocked | **PROVEN** | `TRIAL_PLAN_KEY = "starter_monthly"`, `billingBlocked: blocked && !onTrial`, `hasAccess(null, future) === true` |
| B8 | Plan/cycle from `subscription.notes`, never a client body | **PROVEN** | we set `notes` at creation; the plan id comes from our catalog; no price or plan id is accepted from the client; the webhook reads `entity.notes.planKey` |
| **B9** | Meta Lead Ads — "pending Meta review, email-to-lead is the path today" | **ACCURATE** | The code is **fully built**: webhook, HMAC verify, Graph fetch, OAuth page-connect with `subscribed_fields=leadgen`. It requests `leads_retrieval`, which needs Meta App Review — so the blocker is Meta's, not ours. Email-to-lead is built and working |
| B9 | One-click WhatsApp — "two steps, up to a day" | **ACCURATE** | `startGupshupOnboarding` → customer completes embedded signup → `finishGupshupOnboarding`. Templates then await Meta approval, and `handleNewLead` defers leads while pending (3 references) |
| B9 | AI voice follow-up — "not built" | **ACCURATE** | No Exotel/Twilio/voice-note implementation anywhere in `src/` or `worker/`. The `VOICE_*` enum values exist in the schema but are emitted by **0** code paths |

## The two claims to correct before saying them again

1. **`STOP`** — say "reply STOP to opt out", not "reply anything like 'do not
   message me'". `"do not message"` is genuinely not recognised
   (`NOTED_NOT_FIXED.md` §1).
2. **"Full event log per lead"** — true of the data, not of the screen. Say "we
   record every step, and the lead page shows you the conversation, why it was
   scored, and why anything didn't send."

---

## New tests written

All four import real production code. None re-declares logic it is testing.

| File | Tests | Imports (real modules) |
|---|---|---|
| `tests/sellPath.leadNeverDropped.test.ts` | 13 | `websiteFormSource`, `normalizeGoogleLead`, `googleLeadSchema`, `normalizeImLead`, `normalizeEmailLead`, `normalizeWhatsAppInboundLead` |
| `tests/sellPath.agencyIsolation.test.ts` | 17 | `resolveManagedTarget`, `inboundCallbackUrl`, `makeReportToken`, `verifyReportToken`, `getOrgStats`, `getRepStats`, `getLeadTrend`, `leadRepo`, `getContactIssues` |
| `tests/sellPath.spendAndSending.test.ts` | 21 | `resolveWaTransport`, `hasWhatsApp`, `templatesPending`, `pickTemplate`, `getEntitlements`, `isOutreachBlocked`, `hasAccess`, `PLAN_CATALOG`, `resolveBusinessKnowledge`, `buildKnowledgeSection` |
| `tests/sellPath.ownerControlAndBooking.test.ts` | 17 | `parseCommand`, `buildOfferMessage`, `isStopMessage`, `generateSlots`, `formatSlotLabel`, `resolveBookingConfig`, `resolveNudgeConfig`, `isQuietHour`, `nextAllowedSendTime`, `bookingTemplatesApproved` |

Where a file also reads module **source**, it is to assert ordering or wiring that
cannot be observed from outside — and every such test is labelled `[source]` or
`[ordering]` in its name.

Two of my own assertions were wrong on the first run and were corrected to match
what the code actually does, not the other way round: the client settings page
uses `org.ingestKey` (re-read for the verified client) rather than
`clientOrg.ingestKey`, and the lead page uses `event.findFirst` for the
classification reason rather than listing all events.

---

## Full verification

```
$ npx tsc --noEmit
CLEAN

$ npm test          (three consecutive runs)
run 1:  ℹ tests 305   ℹ pass 305   ℹ fail 0   ℹ duration_ms 25966
run 2:  ℹ tests 305   ℹ pass 305   ℹ fail 0   ℹ duration_ms 23614
run 3:  ℹ tests 305   ℹ pass 305   ℹ fail 0   ℹ duration_ms 39600

$ npm run test:integration
        ℹ tests 6     ℹ pass 6     ℹ fail 0

$ npm run build
 ✓ Compiled successfully
 ✓ Generating static pages (43/43)
```

237 → **305** tests. Deterministic across three runs.

---

## If ten agencies signed up tomorrow, is there anything in this codebase that would stop their client businesses from getting leads answered?

**No — not in the codebase.** The pipeline holds up for ten agencies and their
clients: leads persist before any fallible work and every source funnels through
the same spine, billing and lead caps pool correctly across an agency's clients,
each client sends from its own WhatsApp number with its own templates, tenant
scoping is enforced on reads as well as writes with the resolved org id always
coming from a database row rather than the request, and the queue is designed to
scale horizontally on Postgres. The three things that *would* stop leads being
answered are all outside the code and all in the owner's hands: the **worker
service is still commented out in `render.yaml`** and the web tier is on a free
plan that sleeps — with no worker, every lead sits at INGESTED and nothing is
ever sent; **`META_APP_SECRET` and the Razorpay keys are missing from
`render.yaml`**, and without the former the WhatsApp reply webhook 500s on every
delivery so no reply is ever processed; and **`ANTHROPIC_API_KEY` fails silently**
— without it every lead is classified warm, so no owner alert ever fires while
the product still looks alive. Deploy the worker, set the env vars in §A4, and
ten agencies is a capacity question, not a correctness one.

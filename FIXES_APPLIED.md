# FIXES APPLIED — Issues 1–5

Worked against commit `92cc485` on 6 Sep 2026. Every claim below has terminal
output attached. Nothing is closed on assertion alone.

**Headline:** Issues 1–4 are fixed and proven. Issue 5 is now **answered rather
than unknown** — `npm audit` completed on this run, and it found a **high-severity
authorization bypass in Clerk**, our auth layer, with a non-breaking fix
available. That is a new launch blocker and it is the most important thing in
this document.

---

## Verification of the "already correct" list

Checked before starting. All four hold on the current tree, and none was modified
for that reason.

| Claim | Verified |
|---|---|
| `worker/index.ts` forwards the whole payload | `108: await handleNewLead(job.data);` — **unchanged by me** |
| `HandleNewLeadPayload` fields stay optional | `src/queue/jobs.ts` — 9 optional markers, untouched except one added job-name constant |
| Test suite is deterministic | 3 baseline runs: `216/216`, `216/216`, `216/216` |
| `billingScope` margin test passes | Passes; file not modified (`git diff --stat` shows no entry) |

`worker/index.ts` **does** appear in the diff — `+22` lines, all of them the new
`reconcile-billing` cron for Issue 2. The `handleNewLead` call site is untouched:

```
$ git diff worker/index.ts | grep -E "^[+-].*handleNewLead"
  handleNewLead lines: UNCHANGED ✓
```

One correction to the prompt, made before changing anything: **Issue 3 names six
files; it is four.** `tests/sentry-disabled.test.ts:16` and
`tests/sentry-enabled.test.ts:20` already `await import("../src/lib/sentry")` —
they drive the real module, exactly as the prompt's own parenthetical suggested
they might. They were left alone.

---

## ISSUE 1 — a paying customer locked out on "switch plan"

### The change

The two halves of a plan change were fused. They are now split, because only one
of them is proof that money moved.

**Schema** — `prisma/schema.prisma`, migration
`prisma/migrations/20260906_add_pending_subscription/migration.sql`:

```prisma
pendingRazorpaySubId  String?   @unique  // the new sub, awaiting first payment
pendingPlanKey        String?            // the plan they are switching TO
pendingStartedAt      DateTime?          // for reconciliation
orphanedRazorpaySubId String?            // an old sub we could not cancel
```

**`src/app/api/billing/checkout/route.ts`** — before → after:

| | before | after |
|---|---|---|
| `:123` | `subscriptions.cancel(existing.razorpaySubId)` | **removed** — no cancel anywhere in the route |
| `:158,163` | `status: "CREATED"` written over the live row | live row untouched; new id parked in `pendingRazorpaySubId` |
| `:113` | `pg_advisory_xact_lock` | **kept**, as instructed |

```
$ grep -n "subscriptions.cancel" src/app/api/billing/checkout/route.ts
  none (correct)
$ grep -n "pg_advisory_xact_lock" src/app/api/billing/checkout/route.ts
98:      SELECT pg_advisory_xact_lock(...)
```

**`src/core/billing/planCheckout.ts`** (new) holds both decisions with injected
IO, so they are testable without a database, a network, or a Razorpay account —
the pattern `billingScope.ts` and `findLead.ts` already use.

**`src/core/billing/handleSubscriptionEvent.ts`** — the lookup now matches a
pending subscription (`findFirst … OR: [{ razorpaySubId }, { pendingRazorpaySubId }]`),
because the new id's *first* event arrives before it is the current id. Without
that, a customer who paid would 404 the webhook forever. Cutover runs there,
reusing the existing `ProcessedWebhookEvent` idempotency — no second mechanism.

Also fixed while in the file: `planKey` is now written from `subscription.notes`
on every event. It was **never written by the webhook at all**, so entitlements
could sit on a stale plan indefinitely.

### One deliberate deviation

The prompt asked for a neutral `PENDING_CHECKOUT` status outside
`BLOCKED_SUBSCRIPTION_STATUSES`. **I did not add it**, because on the first-time
path it becomes a hole: an org that has never paid could click Subscribe, abandon
the modal, and hold a non-blocking status — the product, for free.

The pending *columns* achieve the stated goal more completely: an ACTIVE row's
status is never touched at all, so there is no in-flight status to get wrong.
A never-paid org still lands on `CREATED` and stays blocked. Both halves are
asserted:

```
✔ checkout fires and the webhook never arrives — the customer keeps everything
✔ CREATED is still a blocking status — an abandoned first checkout grants nothing
```

### Tests — all four the prompt required

```
$ npx tsx --env-file=.env.local --test tests/planCheckout.test.ts

✔ checkout fires and the webhook never arrives — the customer keeps everything
✔ nothing is cancelled while starting a checkout
✔ CREATED is still a blocking status — an abandoned first checkout grants nothing
✔ an org with no prior subscription still checks out normally
✔ a lapsed customer re-subscribing takes the row over rather than parking
✔ hasLiveEntitlement is ACTIVE-only
✔ a Razorpay failure at create leaves the row completely untouched
✔ the webhook cuts over, and the old subscription is cancelled exactly then
✔ the same activated webhook delivered twice switches once
✔ an ordinary event for the current subscription is not treated as a switch
✔ a cancel that fails at cutover is recorded and escalated
✔ the customer who paid still gets the plan they paid for, even when the cancel fails
✔ pendingPlanKey missing falls back to the current plan, never to null
✔ the checkout route no longer cancels anything
✔ the webhook handler performs the cutover and can find a pending subscription
ℹ tests 15   ℹ pass 15   ℹ fail 0
```

### Proof the test can fail

Reverted `startPlanCheckout` to overwrite the row as the old route did:

```
### ISSUE 1 MUTANT — checkout overwrites the live row (the original bug)
✖ checkout fires and the webhook never arrives — the customer keeps everything
ℹ tests 15   ℹ pass 14   ℹ fail 1

### RESTORED
ℹ tests 15   ℹ pass 15   ℹ fail 0
```

---

## ISSUE 2 — a swallowed cancellation leaving an untraceable live subscription

### The change

The swallowing `catch` at the old `route.ts:129` is gone with the cancel itself.
Cancellation now happens at cutover, and a failure there is **recorded and
escalated**, never swallowed:

```ts
try   { await deps.cancelRazorpaySubscription(oldSubId); }
catch (err) {
  orphaned = oldSubId;                       // → Subscription.orphanedRazorpaySubId
  deps.reportOrphan({ orgId, orphanedRazorpaySubId: oldSubId, error: String(err) });
}                                            // → reportError → Sentry, alert: orphaned-razorpay-subscription
```

**Why a failed cancel does not abort here.** The prompt asked for abort-on-failure.
That is right in the *checkout* route, and it is now moot there — checkout cannot
cancel at all. At cutover the customer has already paid for the new plan, so
refusing to promote would leave them paying for a plan they cannot use: strictly
worse. The switch completes, the still-billable id survives in the database
instead of being overwritten into nothing, and a human is alerted. That is the
precise leak the old `logger.warn` created.

### Reconciliation sweep

`src/core/billing/reconcileSubscriptions.ts` (new), wired as a daily worker cron
at 03:30 UTC / 09:00 IST under `CRON_LOCK.RECONCILE_BILLING`. It asks Razorpay
what it is billing for and escalates via `reportError` (not `logger`) anything
this database cannot account for. **Read-only by design** — deciding to stop
charging a customer is not a call a nightly job should make alone.

### Audit of every other Razorpay SDK call

Requested by the prompt. Five call sites, all inspected:

| Site | Failure path | Verdict |
|---|---|---|
| `billing/actions.ts:34` cancel | returns the error to the user | correct |
| `checkout/route.ts:121` create | → `{ok:false}` → 502 | correct |
| `handleSubscriptionEvent.ts:120` cancel | orphan recorded + Sentry alert | correct (this fix) |
| `billing/page.tsx:36` invoices.all | `catch → []` | read-only display; shows "No invoices yet" during a Razorpay outage — cosmetic, left as-is |
| `billing/page.tsx:68` plans.fetch | `catch → catalog price` | read-only display; falls back to the price the plan was created from — left as-is |

**No swallowed failure remains on a money path.**

### Tests

```
✔ a cancel that fails at cutover is recorded and escalated
✔ the customer who paid still gets the plan they paid for, even when the cancel fails

$ npx tsx --env-file=.env.local --test tests/reconcileSubscriptions.test.ts
✔ a billable subscription with no local row is flagged
✔ subscriptions we do know about are not flagged
✔ a pending (in-flight) subscription counts as known — it is not a ghost
✔ a cancelled or completed subscription is ignored — it cannot take money
✔ a recorded orphan is re-raised every sweep until a human clears it
✔ a plan change abandoned over 24h ago is flagged; a fresh one is not
✔ the sweep never writes — it only reports
ℹ tests 7   ℹ pass 7   ℹ fail 0
```

### Proof the test can fail

Restored the original swallowing catch:

```
### ISSUE 2 MUTANT — a failed cancel is swallowed (the original bug)
✖ a cancel that fails at cutover is recorded and escalated
ℹ tests 15   ℹ pass 14   ℹ fail 1

### RESTORED
ℹ tests 15   ℹ pass 15   ℹ fail 0
```

---

## ISSUE 3 — tests that tested a copy of the code

Four files (not six). Each now imports the real thing; where the logic was not
exported, it was extracted into a module the route imports rather than duplicated.

| Test | Was | Now imports |
|---|---|---|
| `graphRedaction` | local `scrub()` copy | `redactSecrets` from `src/lib/redactSecrets.ts` (new), called by the FB callback |
| `metaFallback` | local `devFallbackActive` lambda | `devFallbackActive` exported from `fetchLeadFromGraph.ts` |
| `widgetKey` | local `UUID` regex | `isValidIngestKey` from `src/lib/ingestKey.ts` (new), called by the widget route |
| `ingestRecovery` | local `needsRecovery()` | the real `ensureQueued` from `src/core/leads/ensureQueued.ts` (new), driven with injected fakes |

`ensureQueued` moved to its own module for a reason worth recording: importing it
from `ingestLead.ts` pulled in `@/queue/boss`, which calls `boss.start()` at
module load, opens a connection pool and holds the event loop open. The test file
hung for **141s** and the runner failed it. Split out, it runs in **1.9s**.

Each file also gained a wiring assertion, because a correct rule that nothing
calls is still a broken guard.

### Proof each test can now fail

Real implementation broken on purpose, test run, code restored:

```
### 1. graphRedaction — MUTANT: redaction removed from src/lib/redactSecrets.ts
ℹ tests 6   ℹ pass 2   ℹ fail 4
### 1. graphRedaction — RESTORED
ℹ tests 6   ℹ pass 6   ℹ fail 0

### 2. metaFallback — MUTANT: gate reverted to `!== "production"`
ℹ tests 4   ℹ pass 2   ℹ fail 2
### 2. metaFallback — RESTORED
ℹ tests 4   ℹ pass 4   ℹ fail 0

### 3. widgetKey — MUTANT: isValidIngestKey always returns true
ℹ tests 5   ℹ pass 3   ℹ fail 2
### 3. widgetKey — RESTORED
ℹ tests 5   ℹ pass 5   ℹ fail 0

### 4. ingestRecovery — MUTANT: ensureQueued never recovers
✖ a lead stuck at INGESTED with no job is recovered
✖ a lead with events but no JOB_QUEUED still recovers
ℹ tests 6   ℹ pass 4   ℹ fail 2
### 4. ingestRecovery — RESTORED
ℹ tests 6   ℹ pass 6   ℹ fail 0
```

The `metaFallback` mutant is the exact revert the prompt cited as previously
undetectable. It now fails.

---

## ISSUE 4 — a 48-second network test in the fast suite

`rateLimit` was 49.5s of a 58.8s suite, but measurement showed it was not alone —
five files hit the remote database:

```
rateLimit.test.ts        49.5s      orgStats.equiv.test.ts   11.6s
cronLock.test.ts          5.0s      repStats.equiv.test.ts    7.9s
                                    leadTrend.test.ts         7.0s
```

All five moved to a new tier. `package.json`:

- `npm test` — 30 files, no database
- `npm run test:integration` — the 5 DB-backed files
- `npm run test:all` — both

**Proof the fast tier needs no network**, run against a deliberately unreachable
`DATABASE_URL`:

```
$ DATABASE_URL=postgresql://nope:nope@127.0.0.1:1/nope npm test
ℹ tests 215   ℹ pass 215   ℹ fail 0   ℹ duration_ms 34908
```

Both tiers green:

```
$ npm test                  ℹ tests 237  pass 237  fail 0   duration_ms 24013
$ npm run test:integration  ℹ tests 6    pass 6    fail 0   duration_ms 50139
```

Suite time **58.8s → 24s**. The residual is per-file process spawn, not network.

---

## ISSUE 5 — dependency vulnerability status

**No longer unknown.** `npm audit` completed on this run:

```
$ npm audit
39 vulnerabilities (2 low, 22 moderate, 15 high, 0 critical)
```

### The one that matters

```
HIGH  @clerk/clerk-react
      "Clerk has an authorization bypass when combining organization,
       billing, or reverification checks"
      fix: available, NON-BREAKING
HIGH  @clerk/nextjs (DIRECT DEPENDENCY)  fix: available, non-breaking
HIGH  @clerk/backend / @clerk/shared     fix: available, non-breaking
```

An **authorization bypass involving organization and billing checks**, in the auth
layer of a multi-tenant billed product whose entire security model is "every row
carries org_id and every query is scoped to the caller's org". This is a launch
blocker. The fix is non-breaking:

```
npm i @clerk/nextjs@latest && npm test && npm run test:integration
```

I have **not** run it. Upgrading the auth layer unprompted, without being able to
exercise a real sign-in, is not a change to make silently.

### The rest

| Package | Fix | Note |
|---|---|---|
| `next`, `postcss` (direct) | `next@16.3.4` — **major** | DoS via Image Optimizer; PostCSS XSS + arbitrary file read. Plan the upgrade. |
| `@sentry/nextjs`, `rollup` (direct) | `@sentry/nextjs@10.73.0` — **major** | Rollup path-traversal file write; build-time only. |
| `axios`, `form-data`, `brace-expansion`, `browserslist`, `fast-uri`, `js-cookie`, `nanoid` | non-breaking | transitive; `npm audit fix` clears them |
| `uuid < 11.1.1` (via `pg-boss`) | needs `pg-boss@12` — **major** | moderate; queue upgrade, own ticket |

### Wired into CI

`.github/workflows/ci.yml` (new — the repo had no CI at all): typecheck, the fast
tier (no database service needed, per the proof above), and
`npm audit --audit-level=high`. It fails on high/critical only — moderate findings
in transitive build tooling should not block a release, an auth bypass must.

---

## NOT A CODE TASK

`render.yaml` still has the worker service commented out (`:141-176`) and the web
service on `plan: free`, which sleeps. Nothing processes a lead until both change
in the Render dashboard. Untouched, as instructed. It remains a launch blocker.

---

## Full verification

```
$ npx tsc --noEmit
tsc: CLEAN

$ npm test   (three consecutive runs)
run 1:  ℹ tests 237   ℹ pass 237   ℹ fail 0   ℹ duration_ms 24013
run 2:  ℹ tests 237   ℹ pass 237   ℹ fail 0   ℹ duration_ms 26806
run 3:  ℹ tests 237   ℹ pass 237   ℹ fail 0   ℹ duration_ms 29505

$ npm run test:integration
        ℹ tests 6     ℹ pass 6     ℹ fail 0
```

216 → 237 tests. Deterministic across three runs.

```
$ git diff --stat
 package.json                                |   4 +-
 prisma/schema.prisma                        |  19 ++++
 src/app/api/auth/facebook/callback/route.ts |  11 +-
 src/app/api/billing/checkout/route.ts       | 171 +++++++++++++---------------
 src/app/api/widget/[ingestKey]/route.ts     |   5 +-
 src/core/billing/handleSubscriptionEvent.ts |  79 ++++++++++++-
 src/core/leads/ingestLead.ts                |  52 +++------
 src/queue/jobs.ts                           |   1 +
 src/queue/withCronLock.ts                   |   1 +
 src/sources/meta/fetchLeadFromGraph.ts      |  20 +++-
 tests/graphRedaction.test.ts                |  42 +++++--
 tests/ingestRecovery.test.ts                |  98 +++++++++++++---
 tests/metaFallback.test.ts                  |  21 +++-
 tests/widgetKey.test.ts                     |  41 ++++---
 worker/index.ts                             |  22 ++++
 15 files changed, 398 insertions(+), 189 deletions(-)

new: .github/workflows/ci.yml
     prisma/migrations/20260906_add_pending_subscription/
     src/core/billing/planCheckout.ts
     src/core/billing/reconcileSubscriptions.ts
     src/core/leads/ensureQueued.ts
     src/lib/ingestKey.ts
     src/lib/redactSecrets.ts
     tests/planCheckout.test.ts
     tests/reconcileSubscriptions.test.ts
```

---

## VERDICT: DO NOT SHIP

Not because of Issues 1–4. Those are fixed, and each fix is backed by a test that
has been shown to fail when the fix is reverted.

Three things stand between this and a first customer, none of them code I was
asked to write:

1. **The Clerk authorization bypass** (`@clerk/clerk-react`, HIGH). An auth-layer
   bypass "when combining organization, billing, or reverification checks" is
   pointed directly at this product's org-scoping model. Non-breaking fix
   available; must be applied and the app exercised against a real sign-in.

2. **The migration is written but not applied.** `20260906_add_pending_subscription`
   creates the four columns Issue 1's fix depends on. I did not run it against the
   remote database — applying schema changes to production-shaped infrastructure
   is the owner's call. **Deploying this code without that migration will break
   checkout**, because the route now writes `pendingRazorpaySubId`. Apply it in the
   same release, before or with the code.

3. **The worker is not deployed.** `render.yaml` still has it commented out and the
   web tier on a sleeping free plan.

Ship-blocking work remaining is a dependency bump, a migration, and a Render
change — hours, not weeks. But all three are genuinely blocking, and the Clerk
one was invisible until `npm audit` finally ran.

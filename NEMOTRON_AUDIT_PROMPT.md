# Velolead — independent audit brief

You are auditing a production-bound multi-tenant SaaS before its first paying
customer. Be adversarial. Assume the previous reviewer was competent but had
blind spots, and that anything he *claims* to have verified may still be wrong.

## What the product is

WhatsApp-first speed-to-lead for Indian SMEs. A lead arrives (web form, Meta ad,
IndiaMART, email, Google Ads, or by messaging the business on WhatsApp), the
system answers within a minute in Hindi/Hinglish, an LLM qualifies the
conversation, only HOT leads interrupt the owner on WhatsApp, and the AI can book
an appointment from the owner's pre-authorised availability.

Stack: Next.js 14 App Router · TypeScript · Prisma + PostgreSQL · pg-boss (queue
lives in Postgres) · a separate worker process (`worker/index.ts`) · Clerk auth ·
Razorpay subscriptions · Claude Haiku for classification and replies · WhatsApp
via Gupshup (BSP) or Meta Cloud API.

## The one rule the whole design serves

**A lead must never be dropped.** Every lead is persisted before any fallible
work; every pipeline step writes an `Event` row so a stuck lead is visible rather
than silently lost. Judge every finding against this: does it risk a lead being
captured but never answered, or answered twice, or answered by the wrong tenant?

## Ground rules

1. **Read the code before claiming anything.** Do not report a bug you have not
   traced to specific lines. Cite `file:line`.
2. **No style opinions.** No naming, formatting, or "consider extracting". Only
   defects, security holes, correctness risks, and money leaks.
3. **Rank by blast radius**, not by how clever the finding is. A cross-tenant
   data leak outranks ten missing null checks.
4. If you find nothing in an area, say so plainly. A short honest report beats a
   padded one.

## Areas already audited — do NOT re-report these unless you find the fix is wrong

These were checked and either verified clean or fixed. Re-deriving them wastes
your effort:

- Every server action (26) has an auth guard; offerings use a shared `guard()`
  helper that calls `requireManagedOrg`.
- Every API route's auth mechanism was enumerated. Facebook OAuth verifies both a
  session and a CSRF state cookie.
- All 13 pg-boss job names have a registered worker handler.
- Prisma queries were scanned for missing tenant scoping. Three unscoped ones are
  intentional: two look up a subscription by Razorpay's unique id from a verified
  webhook, one is the event-retention cron.
- Env schema: 48 declared, all used; nothing used-but-undeclared.
- No `"use client"` component reads env; no secret reaches the browser.
- The un-keyed `/api/webhooks/gupshup` and `/api/webhooks/inbound` routes are
  retired to 410; both onboarding paths now register a per-org ingestKey URL.
- `/design` (component gallery, no auth) returns 404 when NODE_ENV=production.
- Dead code removed: `leadStatus.ts`, `responseTime.ts`, `lib/ids.ts`.

## Where to look hardest — the previous reviewer's blind spots

He tested happy paths and read code he already knew. He did **not** systematically
check:

### 1. Concurrency and idempotency under real races
`ingestLead` dedups on `UNIQUE(orgId, providerLeadId)` plus a 24h phone merge;
`confirmAppointment` and `proposeAppointment` use `pg_try_advisory_xact_lock`;
`sendFollowUp` claims a row by setting `sentAt` before sending. Attack these.
What happens when two webhooks for the same lead land in the same millisecond?
When a job retries after a partial write? When two workers run at once (the
design claims `FOR UPDATE SKIP LOCKED` makes this safe)?

### 2. Money — every path that spends
Claude calls (`src/ai/`) and WhatsApp sends (`src/messaging/`). The billing
gate (`getLeadUsage` → `billingBlocked`) is supposed to make an unpaid or
over-cap org spend **zero**. Find any path that spends before that gate, or that
spends twice for one lead, or a retry loop that re-runs an LLM call. A job that
fails *after* classification and retries will re-classify — find every place that
can happen.

### 3. The 24-hour WhatsApp window
Free-form replies are only legal inside 24h of the lead's last inbound message;
outside it, only approved templates. Find any send that could go out free-form
outside the window (rejected by the provider, so the lead gets silence), or any
place a template is used where free-form would have been free.

### 4. Multi-tenancy at the edges
Inbound resolution (`handleInboundMessage`) picks between "owner command" and
"lead reply" purely by phone number, scoped to the tenant org. Agency users can
act on client orgs via `requireManagedOrg`/`requireAgencyAccess`. Probe for a
path where org A's data reaches org B — especially through the agency
relationship, the report-token analytics share, or the widget/ingestKey routes.

### 5. Failure modes that are silent
The stated principle is that failure must be *visible*. Find pipeline branches
that `return` without writing an Event, swallow an error without logging, or
leave a lead in a state no UI surfaces.

### 6. Time and timezone
India has no DST, so a fixed `+05:30` offset is used throughout (booking slots,
nudge quiet hours, billing month, digests). Find off-by-one errors at midnight
IST, month boundaries, or when `startAfter` is computed for a delayed job.

### 7. What the UI promises vs what the code does
The onboarding checklist tells the customer what will happen. Compare each claim
against the code. One such lie was already found and fixed (the UI said templates
were created automatically; a manual connect creates none).

## Output format

For each finding:

```
SEVERITY: critical | high | medium | low
WHERE:    path/to/file.ts:LINE
WHAT:     one sentence — the defect itself
HOW:      concrete inputs or sequence that triggers it
WHY:      what breaks for the business, in terms of the "never drop a lead" rule
```

End with a list of areas you examined and found clean, so the coverage is
auditable. If you disagree with something in the "already audited" list, say so
and show the code.

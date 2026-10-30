# Velolead — Project Memory

## What this is
A WhatsApp-first, zero-setup, Hinglish speed-to-lead tool for Indian SMEs.
VERTICAL-AGNOSTIC: works for ANY business that captures digital leads (products,
services, courses, SaaS, clinics, solar, coaching, etc.) — real estate is the
first/default vertical, NOT a hard dependency. Each org sets a Business Profile
(Organization.config.business = { description, qualifyingTopics }) that drives the
AI's qualifying questions and HOT/WARM/COLD classification; a brand-new org gets
sensible generic defaults so it works out of the box. Resolver:
src/core/org/businessProfile.ts; edited via Settings → Organisation.
New lead → response in under 60s → AI qualifies in Hindi/Hinglish → owner gets ONLY
the hottest leads pushed to their WhatsApp with a "call now" button. Radically
SIMPLER, cheaper, more phone-native than existing Indian CRMs (Leadrat, Kylas, etc.).

## Why we win (the differentiators — these ARE the product, not extras)
1. ZERO SETUP: signup → connect Facebook → live in 3 minutes. No pipeline config.
2. WHATSAPP-FIRST: the owner runs everything from WhatsApp. Web dashboard is
   secondary. No daily login needed.
3. HINGLISH / VERNACULAR: auto-responses and qualifying in Hindi/Hinglish, not
   formal English. Big global tools can't do this naturally.
4. "CALL THESE 3 NOW": we push only the hottest ranked leads to the owner, in
   plain language. We do NOT show a 40-column dashboard.
5. DATA QUALITY: flag fake/unreachable phone numbers BEFORE the owner calls.
6. (V2) AI VOICE follow-up + voice-note WhatsApp messages.

## Current state of the build (update this as you go)
This is now a near-complete, multi-tenant, billed SaaS — NOT an early scaffold.
Do NOT re-scaffold or rebuild existing pieces — extend them. If unsure what exists,
inspect the files first (or ask). What is built and working today:

CORE SPINE
- Reliability spine: ingestLead (dedup by UNIQUE org+providerLeadId, P2002 race
  handling, cross-source phone dedup within 24h), atomic insert + Event log,
  pg-boss enqueue. worker/index.ts runs all 16 jobs (new-lead handling, Meta lead
  fetch, inbound screening, qualification, owner commands/alerts/nudges, follow-ups,
  appointment reminders, daily agenda, warm digest, IndiaMART polling, billing
  reconciliation, event pruning, takeover notice, hand-back check). Horizontal scaling via FOR UPDATE SKIP LOCKED + advisory cron locks.
- WorkerHeartbeat row + /api/health/worker so a dead worker is detectable, not silent.

PIPELINE
- handleNewLead: route to rep → billing/fair-use soft-gate → reachability →
  WhatsApp first-contact via APPROVED TEMPLATE (zero Claude spend) → schedule
  follow-ups. (Owner is NOT alerted here.)
- qualifyLead (on lead reply): Claude classify HOT/WARM/COLD → alert owner ONLY on
  HOT → send AI Hinglish conversational reply (best-effort, 24h-window guarded).
- alertSalesperson: WhatsApp owner alert first (email fallback), then nudgeOwner
  re-pings every 30 min until the owner handles the lead.

WHATSAPP TWO-WAY
- handleInboundMessage: provider-agnostic, tenant resolved by business-number key,
  FAILS CLOSED across orgs. Owner-command grammar (won/lost/called/snooze/relay/
  "ai on") in processOwnerCommand. STOP → per-org OptOut, checked before every send.
- HUMAN TAKEOVER (src/core/leads/humanTakeover.ts): when a person replies to a lead
  (coexistence phone echo via smb_message_echoes, dashboard reply, or relay) the AI
  pauses on THAT lead (Lead.aiPausedAt). Owner resumes with "Let AI continue" or
  "ai on"; safety net (handBack.ts) hands back after nudge.handBackMinutes (default
  30) if the customer waits unanswered. Lists badge paused leads; daily summary
  lists leads waiting on the owner.

LEAD SOURCES (all funnel into the same ingestLead pipeline)
- Meta Lead Ads (OAuth + auto webhook subscribe), Website Form (JS snippet),
  IndiaMART (polled cron), Email-to-lead inbox, Google Ads.

AI / VERTICAL-AGNOSTIC
- BusinessProfile + Offerings catalog (owner-entered priceText, NEVER AI-generated)
  + BusinessKnowledge (FAQs/policies/priceDisclosure) feed classify + reply prompts.
- classifier never throws (defaults to warm); language layer EN/HI/HINGLISH.

PLATFORM
- Clerk auth + provisioning, Razorpay billing (idempotent webhooks, soft-gates that
  PAUSE outreach with zero spend but keep the lead), self-serve 7-day trials (every signup
  is created as an AGENCY org and gets Agency 5 limits while on trial),
  agency/client orgs + rep routing, team invitations + seat limits, analytics with
  shareable report tokens, Postgres-based rate limiting (no Redis).

Next up: see the deferred items — AI VOICE (differentiator #6) is still V2/unbuilt.

## Non-negotiable principle
A LEAD MUST NEVER BE DROPPED. Reliability + simplicity beat features and cleverness.

## Tech stack (don't substitute without asking)
Next.js (App Router) + TypeScript · PostgreSQL + Prisma · pg-boss queue (in
Postgres, no Redis) · separate worker process (worker/index.ts) · Resend (email)
· WhatsApp via Gupshup or Meta Cloud API (there is no SMS code) · Claude API for
qualification/classification · Clerk auth · Render (persistent, NOT serverless).

## The reliability pattern (spine of the app)
Inbound webhooks do the MINIMUM and return 200 in <2s:
verify → insert lead idempotently (UNIQUE org_id+provider_lead_id) → enqueue job
→ return 200. NOTHING slow (Graph fetch, LLM, messaging) in the request path.
A durable worker does slow work with retries + backoff + dead-letter. Every lead
persisted before any fallible work; an events table logs each step so a failed
lead is visibly STUCK, never silently lost.

## Data model notes
Lead carries: UNIQUE (org_id, provider_lead_id), first_response_at,
score (HOT/WARM/COLD), reachability_status (unknown/valid/suspect).
Organization carries a language field (en/hi/hinglish). org_id on every tenant table.

## Architecture boundaries (keep clean so gaps slot in without rewrites)
src/sources/   = lead-source abstraction (Meta, website-form, IndiaMART, email-inbox,
                 Google Ads all built; each normalises to ingestLead — add new ones here)
src/messaging/ = channel abstraction (leads are messaged on WhatsApp only; email is
                 used for owner alerts and invites)
src/ai/        = prompts + classifier + language layer (English/Hindi/Hinglish), editable.
                 Prompts read the per-org Business Profile (businessProfile.ts) so the AI
                 adapts to any vertical; pass it from the pipeline, never hardcode a vertical.
src/core/      = framework-agnostic business logic

## Multi-tenancy
Every row carries org_id. Every query scoped to caller's org. Never cross-org data.

## Security notes (learned the hard way)
- Secrets only in env vars, never hardcoded. Per-org WhatsApp/page tokens are stored
  ENCRYPTED (tokenCrypto), never in plaintext.
- Razorpay billing is BUILT (src/app/api/webhooks/razorpay): it verifies the
  signature, reads plan/billing-cycle from subscription.notes on the webhook (NEVER
  from the client body), and dedupes events via ProcessedWebhookEvent. Keep these
  invariants if you touch it.
- An ingest key is PUBLIC (every website widget embeds it) — never a credential on
  its own. Gupshup callback URLs also carry a signed token (src/lib/gupshupCallbackAuth.ts),
  and owner-command lookup never searches across orgs.
- Multi-tenant inbound FAILS CLOSED: never guess a lead's org across tenants
  (cross-org fallback is dev-only, behind ALLOW_CROSS_ORG_INBOUND_FALLBACK).

## How we work
Build in SMALL, TESTABLE steps. After each: explain what you built + how I test it,
then STOP. Don't start the next step until I confirm. If a request expands scope
or changes the stack, PAUSE and ask.s
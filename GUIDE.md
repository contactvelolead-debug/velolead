# Velolead — the file to open when something is wrong

Written for the version of you that is alone, on a call, and something is not
working. Start at the symptom table. Everything else is reference.

---

# 1. Symptom → cause

The rule underneath all of these: **a lead is captured before anything that can
fail.** So if a lead exists but nothing happened to it, the capture worked and
something downstream did not. That is always the shape of the problem.

| What you see | Almost always this | Where to look |
|---|---|---|
| **Lead appears, no WhatsApp ever sent** | The worker is not running | `/api/health/worker` must return **200**. 503 = dead. Restart `npm run start:worker` |
| **Nothing at all — no lead either** | Wrong ingest key, or the request never arrived | The key is per-org. Check `Sources → Website Form` for that **exact** org |
| **Lead says "Not contacted"** | The card itself prints the real reason underneath | Read it. Do not guess. It says templates-pending / no-WhatsApp / billing-paused |
| **No lead is ever HOT, so no alert ever fires** | `ANTHROPIC_API_KEY` missing or out of credit | The classifier **never throws** — it defaults to `warm` and logs. Nothing errors. Check the key |
| **Hot lead found, but no alert reaches the phone** | `ownerWhatsappNumber` is not set on that org | `Settings → Organisation`. Unset = it silently falls back to email |
| **Outbound works, replies never come back** | Callback URL not set in Gupshup | `Settings → WhatsApp` shows the URL. Paste it into Gupshup → Webhooks |
| **Replies stop for two orgs at once** | Two orgs share one Gupshup app name | The tenant resolver **fails closed** on an ambiguous match, by design. One app name per org, always |
| **Everything captured, nothing sent, no errors** | The org is over its lead cap, or its plan lapsed | `/billing`. Over cap = outreach paused with zero spend. Working as designed |
| **Agency tab shows an upgrade card** | The org has no agency plan | See §4 — the promotion is automatic on payment |
| **Checkout crashes / 503** | A Razorpay plan id env var is missing | `RAZORPAY_PLAN_<SLUG>_MONTHLY`. A missing one degrades to "contact sales" |
| **Call button does nothing** | You are on a laptop | It is a `tel:` link. It opens a phone's dialer. Works on mobile |
| **A whole tier says "contact sales"** | That tier has no Razorpay plan id set | Expected until you create it. Not a bug |

---

# 2. The three commands worth memorising

```bash
# Is the worker alive? 200 = yes, 503 = dead.
curl https://velolead.in/api/health/worker

# Is the app and database alive?
curl https://velolead.in/api/health

# Push a test lead through the real pipeline.
curl -X POST https://velolead.in/api/webhooks/inbound/<INGEST_KEY> \
  -H "Content-Type: application/json" \
  -d '{"name":"Test","phone":"+91XXXXXXXXXX"}'
```

If the third one produces a WhatsApp on your phone, the whole spine is working:
intake → queue → worker → reachability → send.

---

# 3. The map — what lives where

## The spine (touch carefully)

| Path | What it is |
|---|---|
| `src/core/leads/ingestLead.ts` | Every lead from every source enters here. Dedup, atomic insert, enqueue |
| `src/core/pipeline/handleNewLead.ts` | Route → billing gate → reachability → first WhatsApp → schedule follow-ups |
| `src/core/pipeline/qualifyLead.ts` | On a lead's reply: classify, alert the owner only if HOT, send the AI reply |
| `src/core/leads/handleInboundMessage.ts` | Every inbound WhatsApp. Resolves the tenant, **fails closed** if it cannot |
| `src/core/pipeline/processOwnerCommand.ts` | `won` / `lost` / `called` / `snooze` / `cancel` from the owner |
| `worker/index.ts` | Runs every job. Nothing happens without this process alive |

## Money

| Path | What it is |
|---|---|
| `src/billing/planTiers.ts` | **The price list, as data.** Change a price or cap here — everything else follows |
| `src/billing/plans.ts` | Generated from planTiers. Do not hand-edit the catalog |
| `src/core/billing/handleSubscriptionEvent.ts` | The Razorpay webhook handler. Also promotes an org to AGENCY |
| `src/app/api/billing/checkout/route.ts` | Creates the subscription. The old one is cancelled only after the webhook confirms |

## AI

| Path | What it is |
|---|---|
| `src/ai/prompts/classifyLead.ts` | Decides HOT / WARM / COLD |
| `src/ai/prompts/conversationReply.ts` | Writes the reply to the lead |
| `src/core/org/businessProfile.ts` | Turns an org's profile + offerings + FAQs into what the prompts read |
| `src/ai/classifier.ts` | **Never throws.** Defaults to `warm` on any failure |

## WhatsApp

| Path | What it is |
|---|---|
| `src/messaging/whatsapp/providers/gupshup.ts` | The Gupshup provider. Sends the template name when no UUID is mapped — that is correct |
| `src/messaging/whatsapp/waCreds.ts` | Which credentials an org sends with. **Refuses the env fallback in production** |
| `src/messaging/whatsapp/defaultTemplates.ts` | The five template names and bodies a customer must create in Gupshup |

## Multi-tenancy

| Path | What it is |
|---|---|
| `src/auth/requireManagedOrg.ts` | **The single chokepoint** for acting on another org. Every agency write goes through it |
| `src/core/org/resolveOrg.ts` | Which tenant an inbound message belongs to. Ambiguous → null → dropped |

---

# 4. How agency mode actually turns on

This confused you once, so it is written down.

**Everyone sees the same navigation**, including the **Agency** tab. There is no
per-plan menu.

A non-agency clicking it gets an upgrade card — *"One login, many isolated
dashboards"* — and a button to `/billing`. Nothing is hidden; it is a sales
surface.

When they buy an agency plan:

1. Razorpay sends `subscription.activated`
2. `handleSubscriptionEvent` reads `planKey` from `subscription.notes` — set by
   us at checkout, so it cannot be forged by a client
3. If it is an agency plan, the org is promoted `STANDARD → AGENCY`
4. The Agency tab becomes functional immediately

**No human in the loop.** You never flip a switch for a customer.

The promotion is deliberately **one-way**: a lapsed agency keeps `type=AGENCY` so
it can still see the clients it created. Access is handled elsewhere — outreach
pauses for those clients the moment the agency's subscription stops being ACTIVE,
and adding more clients is blocked. Reverting the type would orphan live data.

---

# 5. Things that will bite you

**The database is baselined.** Never run `prisma migrate deploy` or
`prisma db push`. Apply SQL by hand:
```
npx prisma db execute --schema prisma/schema.prisma --file <migration.sql>
npx prisma migrate resolve --applied <migration-folder-name>
npx prisma generate
```

**One WhatsApp number = one org.** Connecting the same Gupshup app to two orgs
makes the tenant resolver ambiguous, and it fails closed — replies stop for
**both**. To move a number, disconnect it first.

**Clerk development and production have separate user lists.** Switching to live
keys means your old accounts do not exist. You sign up fresh, get a new org, and
must reconnect WhatsApp on it.

**Razorpay test and live modes do not share plans or keys.** Going live means
recreating both.

**Renaming a plan key strands existing rows.** This has already happened once:
a Subscription still said `agency_monthly` after the ladder became
`agency5_monthly`, so `getEntitlements()` fell through to the zero defaults —
`leadCap: 0` — and the org looked ACTIVE while every lead was silently over cap.
If you rename a tier, migrate the rows.

**The classifier failing is invisible.** No exception, no red anything — every
lead just becomes `warm`, so no alert ever fires while the product looks alive.
If alerts stop, suspect the Anthropic key before you suspect the code.

---

# 6. Recipes

## Look at the database safely

Put a script in `scripts/`, not `/tmp` — `node_modules` will not resolve outside
the project.

```ts
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
(async () => {
  // ... read whatever you need
  await db.$disconnect();
})();
```
```
npx tsx --env-file=.env.local scripts/yourScript.ts
```

Delete the script afterwards. Never print a secret; print whether a field is set.

## Read what happened to a lead

Every step writes an `Event` row against the lead. Query `Event` by `leadId`,
ordered by `createdAt`. Types worth knowing: `INGESTED`, `JOB_QUEUED`,
`REACHABILITY_CHECKED`, `RESPONSE_SENT`, `CLASSIFIED`, `ALERTED`, `FAILED`.
A `FAILED` row's `meta` carries `step` and `error` — that is your answer.

## Change a price or a cap

Edit `src/billing/planTiers.ts` only. The catalog, the yearly twin, the displayed
copy and the enforced limits are all generated from it. Then create the matching
Razorpay plan and set `RAZORPAY_PLAN_<SLUG>_<CYCLE>`.

There is a test that fails if a cap makes a plan unprofitable at full usage —
`tests/billingScope.test.ts`. Trust it.

## Change the trial length

`src/auth/currentUser.ts` → `TRIAL_DAYS`. **Then update `/terms` and `/refund`,
which both state it.** A refund policy that disagrees with the code is the kind
of thing Razorpay and an unhappy customer both read closely.

## Before any push

```
npx tsc --noEmit
npm test
npm run build
```
All three, every time.

---

# 7. The other documents

| File | What it is for |
|---|---|
| **`CLAUDE.md`** | What the product is and the rules it is built on. Read first, always |
| **`GUIDE.md`** | This file — when something is broken |
| **`PRODUCTION.md`** | What must be true before going live. The blockers list |
| **`RAZORPAY_SETUP.md`** | The whole payments setup, once, in order |
| **`SOCIAL_LOGIN_SETUP.md`** | Clerk production + Google sign-in. Facebook and X are deliberately off |
| **`FIXES_APPLIED.md`** / **`LAUNCH_READY.md`** | What two audits found and what was proven |
| **`NOTED_NOT_FIXED.md`** | Things seen and deliberately left. Check here before "finding" something |
| `PHASE1_HANDOFF.md`, `NEMOTRON_AUDIT_PROMPT.md`, `audit-report.md` | Historical. Not needed day to day |

---

# 8. The one rule

From `CLAUDE.md`, and it outranks everything above:

> **A lead must never be dropped. Reliability and simplicity beat features and
> cleverness.**

When you are unsure whether a change is right, ask whether it could cause a lead
to be captured and then silently go nowhere. If it can, it is wrong — however
clever it is.

Every hard-won fix in this codebase is a variation on that one sentence.

# Velolead — Phase 1 design record ("Deal Locking: Lock the Time")

> ## ✅ IMPLEMENTED — 2026-08-09. Do NOT hand this to a fresh agent to build.
>
> Phase 1 is built, tested and applied to the database. This file is kept as the **design
> record**: it explains *why* the pieces are shaped the way they are (especially the
> CORE-vs-BOOKING template split in Addendum A3, and the capacity model in Addendum B).
> Read it before changing booking behaviour. Migration: `prisma/migrations/20260809_add_appointment`.
>
> Phase 2 (payment/token lock via Razorpay) remains **deferred** — blocked on an RBI
> payment-aggregator question that needs Razorpay + a CA, not code.

---

## 0. Hard rules — read before touching anything

1. **NEVER use PowerShell `Get-Content` / `Set-Content` / `Out-File` to edit source files.**
   This repo contains `₹`, `→`, `✓`, `🔥` and box-drawing characters. PowerShell round-trips them
   through the ANSI codepage and double-encodes them (`₹` → `â‚¹`), silently corrupting the file.
   **Use only the `Edit` and `Write` tools.**
2. **The database is baselined.** Do **NOT** run `prisma migrate dev`, `prisma migrate deploy`, or
   `prisma db push`. Apply SQL by hand with `npx prisma db execute --file <path> --schema prisma/schema.prisma`,
   then update `prisma/schema.prisma` to match and run `npx prisma generate`. See `PRODUCTION.md`.
3. **Do not re-scaffold.** This is a near-complete, multi-tenant, billed SaaS. Extend what exists;
   inspect files before assuming they don't.
4. **Never read `process.env` directly in app code.** Use the Zod-validated `src/lib/env.ts`.
5. **Every row carries `orgId`. Every query is scoped to the caller's org.** Inbound resolution
   fails closed across tenants.
6. **A LEAD MUST NEVER BE DROPPED.** Every new failure path keeps the lead, writes an `Event`, and
   degrades — it never throws away work.
7. Build in small steps. After each step: `npx tsc --noEmit` and `npm test` must both be clean.
   **Baseline before you start: 84/84 tests passing, tsc clean.** Never regress it.

---

## 1. What Velolead is

WhatsApp-first, Hinglish, **vertical-agnostic** speed-to-lead tool for Indian SMEs. New lead →
response in under 60s → AI qualifies in Hindi/Hinglish → the owner gets only the hottest leads
pushed to their WhatsApp.

Stack: Next.js 14 App Router + TypeScript · PostgreSQL + Prisma · pg-boss (queue in Postgres, no
Redis) · separate worker process (`worker/index.ts`) · Clerk auth · Razorpay billing · Resend email ·
Claude Haiku 4.5 (`claude-haiku-4-5-20251001`) · WhatsApp via Meta Cloud API **or** Gupshup BSP,
selected per-org by `WhatsAppAccount.provider`. Deployed on Render (persistent, not serverless).

Every org has a **Business Profile** (`Organization.config.business`) that drives the AI's qualifying
questions. Resolver: `src/core/org/businessProfile.ts`. Never hardcode a vertical.

---

## 2. What already exists — do NOT rebuild these

| Area | Where | State |
|---|---|---|
| Lead ingest + dedup + Event log + pg-boss enqueue | `src/core/leads/ingestLead.ts` | done |
| Pipeline: route → billing gate → reachability → first contact → follow-ups | `src/core/pipeline/handleNewLead.ts` | done |
| Qualification: Claude classify HOT/WARM/COLD → alert owner on HOT → AI Hinglish reply | `src/core/pipeline/qualifyLead.ts` | done |
| Owner alert + re-nudge until handled | `alertSalesperson.ts`, `nudgeOwner.ts` | done |
| **Per-org nudge cadence + IST quiet hours** | `src/core/org/nudgeConfig.ts` + `/settings/nudges` UI | done |
| Owner WhatsApp command grammar (won/lost/called/snooze/relay) | `processOwnerCommand.ts` | done |
| **Phase 0 inbound safety screener** (is this sender a customer?) | `src/ai/inboundScreener.ts`, `src/core/pipeline/screenInbound.ts` | done |
| CTWA / wa.me inbound leads | `src/sources/whatsapp/whatsappInboundSource.ts` | done |
| Daily WARM digest | `src/core/pipeline/sendWarmDigest.ts` | done |
| Lead sources: Meta Lead Ads, Website form, IndiaMART, Email inbox, Google Ads | `src/sources/**` | done |
| Billing scope (solo + agency, one code path) | `src/core/billing/billingScope.ts` | done |
| Agency → client config (incl. cross-org admin auth) | `src/auth/requireManagedOrg.ts`, `/agency/client/[orgId]/settings` | done |
| Follow-up scheduling with `boss.send(..., { startAfter })` | `src/core/pipeline/scheduleFollowUps.ts` | **copy this pattern for reminders** |
| Cron advisory locks | `src/queue/withCronLock.ts` (`CRON_LOCK`) | **copy this pattern** |
| Setup notices / trial countdown | `src/core/org/setupStatus.ts` → rendered in `(dashboard)/layout.tsx` | done |

---

## 3. Phase 1 scope

Velolead today ends its best conversations badly. A lead says *"ok I'll take it"* and the AI replies
*"our team will contact you shortly"* — parking a buying-intent lead in dead air. Phase 1 closes that
by having the AI **lock a time** at the yes-moment (site visit, clinic appointment, demo, or
callback), chosen from slots the owner pre-authorised.

Phase 2 (payment/token lock via Razorpay) is **deferred** — blocked on an RBI payment-aggregator
question that needs Razorpay + a CA, not code. Do not build it.

### Trigger

**Every HOT lead**, when booking is enabled for the org. `classifyLead` already defines hot as
*"ready to buy/decide/proceed soon … asking for a demo, visit, quote, or an immediate next step"*
(`src/ai/prompts/classifyLead.ts`). That **is** the ready-to-book signal. **Do not add a new
classifier axis, do not rewrite the classify prompt, do not add a second Claude call for intent.**

### Safety invariants — non-negotiable (the *Moffatt v. Air Canada* rule)

The business is legally liable for what its AI promises. Enforce these **in code, not prompt wording**:

1. **Slots come only from `config.booking.availability`.** The AI selects from a generated list; it
   never parses or invents a time.
2. **The confirmation message is a fixed string**, not AI-generated. The one message that creates an
   obligation is never improvised.
3. **No commercial terms during booking.** Extends the existing rule that `priceText` is
   owner-entered and NEVER AI-generated.
4. **Owner notified instantly and can cancel** (`cancel` in the owner WhatsApp grammar).
5. **Booking is OFF by default**, opt-in per org.

### Three flows

**Flow A — propose** (inside `qualifyLead`, after classification):
```
classify → hot
  └─ booking enabled AND no live appointment AND lead's 24h window open
       → generateSlots() → send 2–3 numbered options free-form (window is open)
       → Appointment(status=PROPOSED, proposedSlots=[…]) + APPOINTMENT_PROPOSED event
       → alertSalesperson as today
  └─ else → today's behaviour, byte-for-byte unchanged
```

**Flow B — confirm** (lead replies with a pick):
```
handleInboundMessage (known lead) → saveReply → qualify-lead
  └─ live PROPOSED appointment? → parseSlotChoice(offeredSlots, message)
        hit  → CONFIRMED, fixed-string confirmation to lead,
               owner alert with the time, schedule −24h / −2h reminders,
               cancel pending follow-up steps
        miss → fall through to normal qualification (NEVER a dead end)
```

**Flow C — remind**: new job `send-appointment-reminder { appointmentId, kind: "T24" | "T2" }`,
scheduled with `boss.send(..., { startAfter })` — exactly the `scheduleFollowUps.ts` pattern.
Idempotent via `remindedAt24` / `remindedAt2` columns, mirroring `FollowUpStep.sentAt`.

A −24h reminder falls **outside** WhatsApp's 24h session window, so it needs an approved template.
**Ship the reminder job dormant**: if the org has no usable reminder template, log the skip and
return cleanly. The appointment, the confirmation and the owner alert all still work. Meta approval
flips reminders on with **no redeploy**. Same degrade-don't-crash shape as `templatesPending` in
`handleNewLead`.

---

## 4. Schema — one migration, applied by hand, TWO files

Postgres will not let a newly added enum value be used in the same transaction that adds it, so the
enum additions must be a separate file, executed first.

`prisma/migrations/manual/1_appointment_enums.sql`
```sql
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_PROPOSED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_BOOKED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_CANCELLED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_REMINDED';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_NO_CAPACITY';
```

`prisma/migrations/manual/2_appointment_table.sql`
```sql
DO $$ BEGIN
  CREATE TYPE "AppointmentStatus" AS ENUM ('PROPOSED','CONFIRMED','CANCELLED','COMPLETED','NO_SHOW');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "Appointment" (
  "id"            TEXT PRIMARY KEY,
  "orgId"         TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE,
  "leadId"        TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE,
  "scheduledFor"  TIMESTAMP(3),
  "durationMins"  INTEGER NOT NULL DEFAULT 30,
  "status"        "AppointmentStatus" NOT NULL DEFAULT 'PROPOSED',
  "proposedSlots" JSONB,
  "reofferCount"  INTEGER NOT NULL DEFAULT 0,
  "confirmedAt"   TIMESTAMP(3),
  "cancelledAt"   TIMESTAMP(3),
  "remindedAt24"  TIMESTAMP(3),
  "remindedAt2"   TIMESTAMP(3),
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "Appointment_orgId_scheduledFor_idx" ON "Appointment"("orgId","scheduledFor");
CREATE INDEX IF NOT EXISTS "Appointment_leadId_status_idx"      ON "Appointment"("leadId","status");
CREATE INDEX IF NOT EXISTS "Appointment_orgId_status_idx"       ON "Appointment"("orgId","status");
```

`scheduledFor` is nullable because a PROPOSED appointment has no fixed time yet — it holds
capacity across all of `proposedSlots` (see Addendum B, "holds"). Booking config lives in
`Organization.config.booking` — **no new column**.

After executing both files: mirror the model into `prisma/schema.prisma`, run `npx prisma generate`,
and confirm `npx prisma migrate status` still reports the baseline as applied.

---

## 5. Files

### New
- `src/core/org/bookingConfig.ts` — resolve/clamp `Organization.config.booking`. Pure, no DB import.
  Mirror the structure and comment style of `src/core/org/nudgeConfig.ts` exactly.
- `src/core/booking/generateSlots.ts` — **pure** slot maths. DB-free, unit-testable. See Addendum B.
- `src/core/booking/capacity.ts` — the one DB query that counts used capacity per slot.
- `src/ai/prompts/parseSlotChoice.ts` + `src/ai/slotChoiceParser.ts` — parse `"2"` / `"4pm"` /
  `"kal 11 baje"` into an index or a preference hint. **Fails open to "no pick"**, mirroring
  `src/ai/inboundScreener.ts`.
- `src/core/pipeline/proposeAppointment.ts`
- `src/core/pipeline/confirmAppointment.ts`
- `src/core/pipeline/sendAppointmentReminder.ts`
- `src/core/pipeline/sendDailyAgenda.ts` — see Addendum B.
- `src/app/(dashboard)/settings/booking/page.tsx` + `actions.ts` + `BookingForm.tsx` — availability
  editor. Follow `src/app/(dashboard)/settings/nudges/` exactly: server page resolves config with the
  same resolver the pipeline uses, client form calls a server action that accepts an optional
  `targetOrgId` and goes through `requireManagedOrg`.

### Changed
- `src/core/pipeline/qualifyLead.ts` — Flow A + Flow B branches.
- `src/core/pipeline/alertSalesperson.ts` — appointment time carried in owner-alert param `{{3}}`
  (reuses the existing 4-param `velolead_owner_alert` — **no new owner template needed**).
- `src/core/pipeline/nudgeOwner.ts` — stop nudging while an appointment is CONFIRMED **and
  `scheduledFor` is still in the future**. After it passes, resume — an owner who no-showed must
  still be chased to mark the lead won/lost/called.
- `src/core/pipeline/scheduleFollowUps.ts` — cancel pending steps on confirm.
- `src/core/pipeline/processOwnerCommand.ts` — add `cancel` and `reschedule` to the grammar; update
  `/settings/whatsapp-commands` copy to document them.
- `src/queue/jobs.ts` — add `SEND_APPOINTMENT_REMINDER`, `SEND_DAILY_AGENDA` + payload types.
- `src/queue/withCronLock.ts` — add `DAILY_AGENDA: 48_0004` to `CRON_LOCK`.
- `worker/index.ts` — register both jobs; schedule the agenda cron.
- `src/messaging/whatsapp/defaultTemplates.ts` — see **Addendum A**.
- `src/app/(dashboard)/settings/layout.tsx` — add `{ href: "/settings/booking", label: "Booking" }`
  to `TABS`, after `"Reminders"`.
- `src/app/(dashboard)/leads/[leadId]/page.tsx` — appointment card (time, status, cancel action).
- `src/app/(dashboard)/leads/page.tsx` — `📅 <time>` badge on rows with a CONFIRMED appointment.
- `src/app/(dashboard)/agency/client/[orgId]/settings/page.tsx` — render `BookingForm` with
  `targetOrgId={clientOrg.id}`, exactly as `NudgeForm` is already rendered there.

---

## ADDENDUM A — templates and how the owner confirmation is delivered

### A1. The confirmation to the OWNER: free-form first, template fallback

The owner's own 24h WhatsApp window is usually open (they send commands like `called`/`won` to the
business number), so:

1. **Owner's 24h window open** → send **free-form** text. Fixed string, not AI-generated:
   `📅 Confirmed — Priya Sharma, today 7:00 PM. Reply "cancel 4821" if you can't make it.`
   Free-form service messages inside the window are **free** on WhatsApp, so this costs ₹0.
2. **Window closed** → fall back to the existing 4-param `velolead_owner_alert` template with the
   time in `{{3}}` — works today, needs no new approval.
3. **Once approved**, prefer the new `velolead_appointment_confirmed` template for the
   window-closed path, because it reads far better than repurposing the alert template.

Determine "window open" from the owner's most recent INBOUND WhatsApp message — the same query
`src/app/(dashboard)/leads/[leadId]/actions.ts` already uses for the lead-side window.

### A2. Submit both new templates together

`velolead_appointment_confirmed` is submitted **alongside** `velolead_appointment_reminder` so both
clear Meta approval in one round-trip instead of two.

Add both to `DEFAULT_TEMPLATES` in `src/messaging/whatsapp/defaultTemplates.ts` and extend
`TemplateKey`:

```
appointmentConfirmed → velolead_appointment_confirmed
  "✅ Confirmed! {{1}}, aapka time fix ho gaya hai: {{2}}. Hum aapko us waqt call karenge.
   Koi change chahiye toh yahin reply kar dijiye."
  samples: ["Rahul", "aaj 7:00 PM"]

appointmentReminder  → velolead_appointment_reminder
  "⏰ Reminder: {{1}}, aapka time {{2}} par set hai. Milte hain!"
  samples: ["Rahul", "kal 7:00 PM"]
```

Both are **UTILITY** category (they follow a user-initiated transaction), which is the cheap tier —
and free inside the 24h window.

### A3. 🔴 REGRESSION TRAP — read this twice

`summarizeTemplateStatus()` in `src/messaging/whatsapp/providers/gupshupOnboarding.ts` currently reads:

```ts
if (norm.length >= DEFAULT_GUPSHUP_TEMPLATES.length && norm.every(s => s === "APPROVED")) return "approved";
```

It gates on the **array length**. If you simply append two templates to that array, **every org that
is approved today instantly flips to `"pending"`** — and `templatesPending()` in `handleNewLead.ts`
then defers first contact for every new lead, and `setupStatus.ts` shows a false "templates pending"
warning to every customer. That is a lead-delaying, launch-breaking regression.

**Required fix — split core from optional:**

```ts
/** Templates without which the product cannot send at all. Approval gates on THESE only. */
export const CORE_TEMPLATE_KEYS = ["leadReply", "followUp", "ownerAlert"] as const;

/** Booking templates. Submitted for approval, but NEVER gate overall readiness —
 *  an org with these still pending must keep sending first contact normally. */
export const OPTIONAL_TEMPLATE_KEYS = ["appointmentConfirmed", "appointmentReminder"] as const;
```

- `summarizeTemplateStatus` must count **only core** statuses.
- `ensureDefaultTemplates` still submits **all five**.
- Add a dedicated `bookingTemplatesApproved(creds): boolean` used solely by
  `sendAppointmentReminder` to decide dormant-vs-live.
- Update `tests/gupshupTemplates.test.ts`: it currently asserts exactly 3 keys and
  `deepEqual(keys, ["followUp","leadReply","ownerAlert"])`. Change it to assert 5 total keys, and
  **add a new test asserting that an org with the 3 core templates APPROVED and the 2 booking
  templates PENDING still summarizes to `"approved"`.** That test is the regression guard — write it
  before you change the array.

---

## ADDENDUM B — intelligent, load-aware time-slot scheduling

The owner defines the schedule. The AI allocates within it. The owner is told the resulting plan.
If the owner then fails to call, that is on the owner — but **the system must never over-promise the
owner's time.**

### B1. Config — `Organization.config.booking`

Resolved and clamped by `src/core/org/bookingConfig.ts`, same shape/behaviour as `nudgeConfig.ts`
(every field optional, bad input falls back to the default, never throws):

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Booking is opt-in. OFF must behave byte-for-byte like today. |
| `availability` | `[]` | `[{ day: 0-6 (0=Sun), start: "19:00", end: "20:30" }]` — IST wall-clock. |
| `slotMinutes` | `30` | Granularity the day is chopped into. |
| `durationMins` | `30` | How long one appointment blocks. |
| `maxPerSlot` | `1` | Leads the owner can handle in ONE window. `1` = exclusive (site visit, clinic). `5` = a calling window — "first 5 between 7:00–7:30". |
| `maxPerDay` | `10` | Ceiling across all slots, so one evening can't absorb 40 calls. |
| `minNoticeMinutes` | `60` | Earliest a slot may be offered — no "in 5 minutes". |
| `horizonDays` | `7` | How far ahead slots may be offered. |
| `holdMinutes` | `60` | How long a PROPOSED appointment reserves capacity before it frees. |
| `offerCount` | `3` | How many options the AI presents. Clamp 2–4. |
| `timezone` | IST | **Fixed IST offset only.** India has no DST — reuse the `IST_OFFSET_MINUTES` constant approach from `nudgeConfig.ts`. Do NOT add an `Intl`/tz dependency. |

Clamps: `slotMinutes` 15–120, `durationMins` 10–240, `maxPerSlot` 1–20, `maxPerDay` 1–100,
`minNoticeMinutes` 0–1440, `horizonDays` 1–30, `holdMinutes` 5–1440, `offerCount` 2–4.

### B2. Capacity accounting — computed, no cleanup job

```
used(slot) = count(Appointment where orgId = org AND (
               (status = 'CONFIRMED' AND scheduledFor = slot)
            OR (status = 'PROPOSED'  AND createdAt > now - holdMinutes
                                     AND slot ∈ proposedSlots)))
```

A PROPOSED appointment holds capacity on **every slot it offered**, and the hold expires on its own
after `holdMinutes` — no reaper job, no stale rows. Expressing it as a query means capacity is always
derived from truth, never from a counter that can drift.

`src/core/booking/capacity.ts` does this in **one** query per proposal (fetch the org's live
appointments inside the horizon, tally in memory) — not one query per slot.

### B3. `generateSlots` — pure, and this is where the intelligence lives

```ts
generateSlots(config: BookingConfig, now: Date, used: UsedMap, hint?: SlotHint): Date[]
```

Steps, in order:

1. Expand `availability` over `horizonDays` into candidate slots of `slotMinutes`, in IST
   wall-clock, converting to UTC only at the end.
2. Drop slots earlier than `now + minNoticeMinutes`.
3. Drop slots where `used(slot) >= maxPerSlot`.
4. Drop **whole days** where confirmed-that-day `>= maxPerDay`.
5. **Rank.** Earliest-available-first by default. If `hint` carries a lead preference
   (`"after 7pm"`, `"kal"`, `"weekend"`), slots matching it rank first, and non-matching slots are
   still returned **after** them — never filtered away, so the lead always gets options.
6. Return the first `offerCount`.

**Earliest-available-first gives the behaviour the product needs for free.** With
`maxPerSlot = 5`, leads 1–5 all land on 7:00 PM, lead 6 rolls to 7:30 PM, and once the day is full
lead 21 rolls to tomorrow. That IS the load-aware allocation — no scheduler heuristic to tune, no
extra Claude call. Volume changes the answer because volume changes `used`.

**Everything in this function must be pure** — `now` and `used` are parameters, never `Date.now()`
or a DB call. That is what makes the whole allocation unit-testable without a database.

### B4. Zero-slot handling — the case that must not silently fail

If `generateSlots` returns `[]` (owner set no availability, or is fully booked to the horizon):

- **Do not** create an Appointment, and **do not** send slot options.
- Fall through to today's exact HOT-lead behaviour (owner alert + AI reply). The lead is never worse
  off than before Phase 1.
- Write an `APPOINTMENT_NO_CAPACITY` Event with `{ reason: "no_availability" | "fully_booked" }`.
- Surface it to the owner via `src/core/org/setupStatus.ts` (booking enabled + zero availability
  configured = a `warning` notice: *"Booking is on but you haven't set any available times."*) and
  via the daily agenda (below) when the cause is `fully_booked`.

### B5. Race safety on confirm — two leads, one slot

Two leads replying `"1"` at the same instant must not double-book. Wrap the confirm in a
**transaction-scoped Postgres advisory lock** keyed on `(orgId, slotTime)` — reuse the
`pg_try_advisory_xact_lock` pattern from `src/queue/withCronLock.ts`, hashing the key to a bigint.

Re-count capacity **inside** the lock. If the slot filled first:
- tell the lead it just went and re-offer the remaining slots,
- increment `reofferCount`,
- **max one re-offer** (`reofferCount >= 1` → stop, fall through to normal qualification and let the
  owner alert carry it). An unbounded re-offer loop with a hesitant lead is a spam-report risk.

### B6. The owner's timeline — daily agenda

`src/core/pipeline/sendDailyAgenda.ts`, cron'd in the morning IST. Reuse `sendWarmDigest.ts`
wholesale: WhatsApp→email fallback, per-org idempotency via `Organization.config.lastAgendaAt`
(**not** an Event row — `Event.leadId` is NOT NULL and `EventType` is an enum), and
`withCronLock(CRON_LOCK.DAILY_AGENDA, …)`.

Message shape:
```
📅 Aaj 3 calls:
7:00 PM — Priya Sharma (🔥 hot) · 98765 43210
7:30 PM — Raj Mehta · 98765 43211
8:00 PM — Anita K. · 98765 43212

Kal ka din bhar gaya hai (10/10). Aur time chahiye toh Settings → Booking.
```

The last line appears **only** when the next day is at `maxPerDay`. That is the "confirming all the
conditions" feedback loop: the owner learns their capacity is the binding constraint at the moment it
starts costing them leads, in the same message they already read every morning.

Send nothing at all when there are zero appointments — a daily "you have nothing" message is how a
product gets muted.

### B7. Respect quiet hours

The daily agenda and every reminder must pass through `isQuietHour` / `nextAllowedSendTime` from
`src/core/org/nudgeConfig.ts`. A −2h reminder for a 9:00 AM appointment must not fire at 7:00 AM if
the org's quiet hours run until 9:00. Hold it to the next allowed time; if that is after the
appointment itself, **skip it and log** rather than sending a reminder for a meeting that already
started.

---

## 6. Verification — all of it, before you report done

1. `npx tsc --noEmit` clean. `npm test` green — **the existing 84 must not regress.**
2. **Unit tests (new)**
   - `generateSlots`: availability windows, `minNotice`, horizon, `maxPerSlot` roll-forward,
     `maxPerDay` day-skip, IST correctness across a midnight boundary, preference ranking,
     empty-result case.
   - `bookingConfig`: every clamp, garbage input, missing keys, `enabled` defaults to `false`.
   - `parseSlotChoice`: `"2"`, `"7pm"`, `"kal 11 baje"`, `"haan"`, garbage, LLM timeout →
     **fail-open to no-pick** in every failure case.
   - **The Addendum A3 regression guard**: core approved + booking pending ⇒ `"approved"`.
3. **Solo path E2E** — enable booking → website-form lead → reply until HOT → assert slots offered →
   reply `"2"` → assert CONFIRMED, lead confirmation sent, owner alert carries the time, two reminder
   jobs queued with correct `startAfter`.
4. **Agency path E2E** — same via `/agency/client/<id>/settings`, asserting every write lands on the
   **CLIENT** org, never the agency's.
5. **Regression** — with booking disabled (the default), a HOT lead behaves **exactly** as today.
   This is the single most important test in the list.
6. **Negative** — lead replies `"actually no"` → no booking, normal qualification continues.
7. **Dormant reminders** — with `velolead_appointment_reminder` unapproved, confirm a booking and
   assert the reminder job runs, logs the skip, and does **not** throw or retry-storm.
8. **Capacity** — with `maxPerSlot = 5`, six leads in a row → first five get 7:00 PM, sixth gets
   7:30 PM. With the day full → `APPOINTMENT_NO_CAPACITY` and today's fallback behaviour.
9. **Race** — two concurrent confirms on the last seat of a slot → exactly one CONFIRMED, the other
   re-offered once.

## 7. Report format

After each step, state plainly: what you built, which files changed, how to test it manually, and
the current `tsc` / `npm test` result. Then **stop** and wait. Do not start the next step
unprompted. If anything expands scope or changes the stack, **pause and ask**.

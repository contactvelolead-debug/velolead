# Customer #1 — the runbook

One business, onboarded by hand, watched daily for a week. Not ten. One.

The point of customer #1 is **not revenue**. It is to find out which of the
assumptions in this codebase are wrong, while it is still cheap to change them.
Assume some are. The build is ahead of the market learning, and this is how that
gap closes.

Read this once end to end before you contact anybody.

---

## Part 0 — What you are actually testing

Write these down. In seven days you answer each one with evidence, not a feeling:

1. **Does the owner agree with our definition of HOT?** We alert only on HOT
   (`qualifyLead`). If our HOT and their HOT are different, the product is noise.
2. **Do leads actually reply to the first template?** Every default body ends in
   a question specifically so they will. If the reply rate is near zero, nothing
   downstream ever runs and the whole pipeline is decoration.
3. **Does the owner act on the alert?** `nudgeOwner` re-pings every 30 min until
   they do. If they ignore it, we have built a notification they resent.
4. **How long did onboarding really take?** The pitch says 3 minutes. Time it
   honestly, from "yes" to first lead messaged. That number becomes your
   marketing, whatever it turns out to be.

---

## Part 1 — Who to pick

**Required, non-negotiable:**

- They already get **10+ inbound leads a week** from somewhere digital. If you
  have to help them generate leads, you are not testing this product.
- The **owner personally** handles leads, or supervises the one person who does.
  Not a marketing manager. You need whoever feels the pain.
- They already **live in WhatsApp** for business. Everyone in this market does;
  confirm it anyway.
- You can reach them **same-day** for a week. Someone you actually know, or one
  degree away. A stranger will not give you a week of attention for free.

**Good verticals** (in order, for this pipeline): real estate broker or small
builder - coaching / test-prep institute - solar or interiors - diagnostics or
dental clinic - gym chain.

**Refuse, however keen they are:**

- Fewer than 10 leads/week — you will learn nothing in a week.
- Wants a feature built first. Customer #1 gets what exists today.
- Multi-branch with an existing CRM they want integrated.
- Anyone who says "let's see how it goes, no need to talk daily." The daily
  conversation *is* the product of this exercise.

---

## Part 2 — The pitch

Do not sell software. Sell the removal of a specific, named loss.

Opening message, WhatsApp, about four lines. Send it as yourself, not as a
company:

> Bhai, ek chhoti si cheez bana raha hoon. Aapke jo leads aate hain — Facebook,
> website, IndiaMART se — unko 1 minute ke andar WhatsApp pe reply chala jaata
> hai, Hindi/Hinglish mein. Jo serious lagta hai sirf uska number aapko aata hai:
> "inko abhi call karo."
>
> Ek hafta free chalake dikhata hoon. Setup main karunga, aapko kuch nahi karna.
> Agar bekaar laga toh band kar dena.

**What makes this land:** the loss is concrete (a lead who messaged at 9pm and
went to whoever answered), the ask is small (a week, free), and the setup burden
is explicitly yours.

**What kills it:** the words "AI", "CRM", "platform", "dashboard", "automation".
They have all been sold something with those words before, and it did not work.

If they ask what it costs, tell them the truth and anchor it against a person:
"₹1,499 a month for 100 leads. A telecaller is ₹20,000 and goes home at 7."

Do not discount for customer #1. You are giving away the week already, and a
free-forever customer teaches you nothing about willingness to pay.

---

## Part 3 — Before you touch the laptop

Get all of this on WhatsApp **before** the setup call. Chasing it mid-call is how
a 20-minute onboarding becomes two days.

| What | Why it is needed | Where it lands |
|---|---|---|
| Owner's WhatsApp number | Hot-lead alerts go here; without it they silently fall back to email | `/onboarding` step 1 |
| 2–3 sentences: what they sell, to whom, which areas | Drives every classify + reply prompt | `/onboarding` step 2 |
| 4–6 things they need to know about a lead | Becomes `qualifyingTopics` — the questions the AI asks | `/onboarding` step 2 |
| Their price list, in **their own words** | `priceText` is owner-entered and never AI-generated | Settings → Offerings |
| 5–10 FAQs, plus anything the AI must never say | Feeds `BusinessKnowledge` | Settings → Organisation |
| Where leads come from today | Decides which source you connect | `/onboarding` step 3 |
| **A phone number for the bot** | See below — this is the big one | `/settings/channels` |

### The phone number decision — read this twice

This is the single biggest onboarding blocker, and it is not a software problem.

Their existing WhatsApp Business number **cannot** be used from the app and the
API at the same time. Migrating it to the API means they lose the WhatsApp
Business app on their phone for that number. Most owners will refuse once they
understand this, and they are right to.

**So: get a new number.** A ₹200 prepaid SIM, dedicated to lead response. Tell
them plainly:

> Naya number lete hain sirf leads ke liye. Aapka purana number bilkul waisa hi
> chalta rahega — usme koi change nahi.

That removes the objection and the technical blocker together. Put the new number
on their website, their ad forms, their IndiaMART listing. Their personal number
stays untouched.

---

## Part 4 — Setup day

Budget **90 minutes with them, plus a wait for Meta**. Not 3 minutes. Set that
expectation up front — under-promising here costs you nothing, and a surprise
delay costs you the customer.

### 4.1 Account and profile (15 min, with them on the phone)

1. They sign up. Fresh org, **7-day trial** (`TRIAL_DAYS` in
   [currentUser.ts:24](src/auth/currentUser.ts#L24) — note CLAUDE.md still says
   14 days; the code is the truth).
2. `/onboarding` step 1 — owner WhatsApp number.
3. Step 2 — business description and qualifying topics. **Use their words, not
   yours.** This text goes straight into the classify prompt; polished marketing
   copy makes the AI sound like a brochure.
4. Settings → Offerings — their price list, verbatim.
5. Settings → Organisation — FAQs, and the price-disclosure rule. Can the AI
   quote a price, or must it push to a call? Ask; do not assume.

### 4.2 WhatsApp — the part that actually takes time

Try **1-click Gupshup signup** at `/settings/channels` first.

⚠️ **Before the call, prove this path yourself on a throwaway org.**
[gupshupOnboarding.ts](src/messaging/whatsapp/providers/gupshupOnboarding.ts)
parses every response defensively because the field names sit behind the partner
login. If that code has never run against a live partner account, do not discover
it in front of your first customer. If it fails, fall back to manual connect —
app name, source number, API key — using *their* Gupshup account.

Then, whichever path you took:

3. **Paste the callback URL into Gupshup → your app → Webhooks → Callback URL.**

   Copy it from `/settings/channels`. This is the quietest failure in the whole
   product: without it, leads get messaged, they reply, and **nothing arrives**.
   No error anywhere, because from our side nothing happened. No classification,
   no alert, no follow-up. The product looks alive and is dead.

   `getOrgSetupStatus` catches this eventually by noticing that zero inbound
   messages have ever arrived — but "eventually" is after the customer has
   already lost faith. Paste it now, then verify it in 4.4.

4. **Templates go to Meta for approval.** `leadReply`, `followUp` and `ownerAlert`
   are the three that gate readiness. Usually a few hours, sometimes 24.

   Until they are approved, `handleNewLead` **defers** first contact — re-checking
   every 10 minutes and giving up after about 3 hours
   ([handleNewLead.ts:18-19](src/core/pipeline/handleNewLead.ts#L18-L19)). A lead
   arriving in that window is saved, but may never be messaged.

   **So: do not connect their lead source until templates are approved.** Finish
   4.1 and 4.2, then stop and wait. Come back to 4.3 the next morning.

### 4.3 Connect ONE source (10 min, next day)

Meta Lead Ads if they run ads (`/api/auth/facebook`) - the website widget if they
have a form (`/sources/website`) - IndiaMART if that is where their volume is.

**One only.** Two sources means two failure modes to debug when something goes
quiet, and you will not know which one broke.

### 4.4 Prove the whole loop before you leave

Do this yourself, from your own phone, end to end. Do not declare success on a
green badge.

1. Submit a real lead through the source you connected.
2. Confirm it appears at `/leads` within seconds.
3. Confirm the first WhatsApp message arrives on your phone in under 60s.
4. **Reply to it** with something clearly hot: *"Kal subah call kar lena"*.
5. Confirm the reply appears on the lead in the dashboard. **If it does not, the
   callback URL is wrong.** Go back to 4.2 step 3.
6. Confirm the owner gets a HOT alert on WhatsApp.
7. Have the owner reply `won` to it, and confirm the lead status changes.

Then do it once more with a cold lead (*"galat number"*) and confirm the owner is
**not** alerted. The silence is a feature, and they should see it working.

8. Check `/api/health/worker` returns a recent heartbeat. A dead worker means
   every lead sits in the queue untouched, and nothing else on this list matters.

---

## Part 5 — The week

### Every morning, 5 minutes, before you message them

- `/api/health/worker` — heartbeat recent?
- `/leads` — did every lead from yesterday get a first response?
- Any lead carrying a `FAILED` event or a contact-issue badge?
- Any lead still unclassified 12h after it replied?

### Every evening, 10 minutes, with the owner

One WhatsApp message. The same three questions daily:

> 1. Aaj kitne leads aaye, kitno ko aapne call kiya?
> 2. Jo "hot" bataye — sach mein hot the?
> 3. Koi lead aisi thi jo hot honi chahiye thi par nahi aayi?

**Question 3 is the important one.** A false HOT is annoying. A missed HOT is the
product failing at its one job — and the owner will not volunteer it. You have to
ask every single day.

### The measurement that decides everything

Twice in the week — midweek and at the end:

1. Export their real conversations.
2. Have **the owner** label each one hot / warm / cold. Their labels, not yours.
3. Compare against what the classifier said.
4. Add every disagreement to
   [tests/accuracy/fixtures.ts](tests/accuracy/fixtures.ts) with the owner's
   label, then run `npm run test:accuracy`.

This turns your harness from a thing that tests your opinions into a thing that
tests reality. It is the highest-value hour of the week.

**Threshold:** if HOT precision is below roughly 70% by day 4 — more than 3 in 10
alerts are junk — stop adding fixtures and rewrite `CLASS_DEFINITIONS` in
[classifyLead.ts](src/ai/prompts/classifyLead.ts) against what you have learned.
Trust in that alert is the entire product, and it does not survive a bad week.

---

## Part 6 — When it goes quiet

Symptoms map to causes almost one to one. Check in this order:

| Symptom | Almost always | Where to look |
|---|---|---|
| Leads arrive, none messaged | Templates not approved, or worker dead | `/settings/channels`, `/api/health/worker` |
| Messaged, but replies never appear | **Callback URL missing** | Gupshup → app → Webhooks |
| Replies appear, no classification | Claude key, or the worker | Worker logs, `Event` rows |
| Classified HOT, owner not alerted | Owner WhatsApp number unset | Settings → Organisation |
| Everything paused, no error shown | Billing gate or lead cap | `OUTREACH_PAUSED_BILLING` events |
| One specific lead went silent | They opted out | `OptOut` table for that phone |
| Website form says thanks, no lead | *Fixed 2026-09-09* — the widget was swallowing non-2xx | — |

Every step writes an `Event` row. The per-lead page shows a curated view; when it
does not explain what happened, query `Event` directly for that `leadId`. A lead
that failed is visibly stuck, never silently lost — use that.

---

## Part 7 — Day 7, the money conversation

Do not ask "did you like it?". They will say yes to be kind and you will learn
nothing. Ask:

> Ab band kar doon, ya chalu rakhein? Chalu rakhna hai toh ₹1,499 mahina.

Then stop talking and let them answer.

**They pay** → you have a business. Onboard customer #2 the same way, by hand. Do
not automate onboarding until you have done it manually five times.

**They hesitate on price** → the product works; the price is wrong or the value is
not visible. Ask what it would have to do to be worth it, and listen properly.

**They say no** → the most useful outcome of the week, provided you get the real
reason. Push past the polite one. "Kya kami thi?" then wait. Whatever they say is
worth more than another month of building.

---

## The one rule for this week

**Do not build features.** Not AI voice, not a new source, not a dashboard
improvement. Fix only what breaks for this one customer, and write down
everything else.

You have 28,000 lines of code and zero customers. The constraint is not code.

# Test Velolead from A to Z, then give me my own checklist

You are working on Velolead. Read `CLAUDE.md` first, then `TESTING_TODAY.md`, `FIRST_CUSTOMER.md`,
`OBJECTIONS.md`, `NOTED_NOT_FIXED.md`, `PRODUCTION.md` and `LAUNCH_READY.md`. Some of these docs are
old, so the code wins whenever they disagree. List every disagreement you find.

I want to know whether I can put an agency's client on this product. Test everything you can yourself.
Only hand me what truly needs my phone, my card or my login. I am a solo non-specialist founder and I
check claims. Write the report in simple Hinglish.

`CLAUDE.md` says to stop after each step. For this pass, do not stop between phases. Stop only for a
stop condition below, or when you finish.

## Your job is to find problems, not fix them

- Do not fix product code, and do not change a test to make it pass.
- For each failure, find the root cause, give the `file:line`, and suggest the smallest fix. I decide
  what gets fixed.
- Do not commit, push, merge, or change any existing file. The only things you may create are the
  report, the checklist, and temporary test files outside the repo.

## Safety rules

`.env.local` points at the live Supabase database (confirm the host, and never print a secret). My
laptop worker may be running against that same database, so any lead written there can be picked up
and processed for real.

Never do any of these:

- Stop or restart my laptop worker, or change anything on Render, Razorpay, Clerk, Gupshup or Meta.
- Run `prisma db push`, `prisma migrate`, `prisma db execute`, or any write to the live database.
  Read-only `SELECT`s are fine, without printing customer data.
- Run `npm run smoke -- lead`, `scripts/simulateLead.ts` against production, or
  `scripts/cleanTestLeads.ts` (it has a hardcoded org and deletes its leads).
- Send a real WhatsApp message or email to anyone, or make a real payment.
- Touch another session's work. The working tree may hold uncommitted Meta Embedded Signup work from
  a session using `PROMPT_meta_embedded_signup.md`. Do not edit, stash, reset or clean it.

**Before running any test or script, read it.** If it writes to a database, it may only run against
the throwaway database in Phase 3. If there is none, mark it NOT RUN and say why.

Stop and tell me at once if you may have written to the live database, sent a real message, or
exposed a secret. Stop if a required step would break a rule above.

## Phase 0: What exactly is being tested

1. Record the `origin/main` commit (Render deploys `main`), the current branch, and `git status`.
2. Create a detached worktree of `origin/main` outside the repo and test that, because it is what is
   live. Install dependencies there. Give it the env values it needs without changing anything in my
   repo, and delete any copy of secrets when you finish.
3. List uncommitted work as "not live, not tested". Check whether the "Before you start — pick the
   right number" warning in `WhatsAppConnect.tsx` is on `origin/main`, and report it as not live if not.
4. Read-only, count the live database's `WhatsAppAccount`, `Organization` and `Lead` rows.

## Phase 1: Static checks

- `npx tsc --noEmit`
- `npx prisma validate`
- `npm run build`, confirming it does not need anything that only exists on my machine
- `npm run lint`. ESLint may not be installed. If so, report that and do not install it.

## Phase 2: The existing test suites

1. Read each test before it runs. Sort every one in `tests/` as pure, or as touching a DB or network.
2. Run the safe ones from `npm test`, plus the pure ones missing from the script's list. List every
   test file that the `test` script never runs, because nobody is getting that protection today.
3. For any failure, rerun it alone to separate a real failure from a flaky one.
4. Look for tests that pass without proving anything, such as source-text checks standing in for
   behaviour. Name the behaviours protected only by such checks.

## Phase 3: The real pipeline on a throwaway database

If Docker or a local Postgres is available, create a throwaway database and apply the schema to it
only. Run the web app and a separate worker against it from the worktree.

- Environment variables override `--env-file`, so override `DATABASE_URL` and every direct DB URL in
  the process environment. Before any write, print only the DB host, and abort if it is not local.
- Blank every real sending credential and fallback number, using `src/lib/env.ts` for the full list.
- Point WhatsApp at a local mock server. `GupshupProviderConfig.apiBaseUrl` exists for this, and a
  localhost address needs `GUPSHUP_ALLOW_LOCAL_MOCK=true` in that local process. Do the same for any other outbound service, and record what the mock received.
- Use a mock for Claude where you can. Live Claude spend is allowed only for `npm run test:accuracy`,
  once, against the throwaway database. Report the cost.

If you cannot create the database, mark all of Phase 3 NOT RUN. Do not fall back to the live database.

Test each of these and record the evidence (row, event, or mock request):

**A lead is never dropped**
- Each source reaches `ingestLead`: website form, generic inbound, Meta webhook, IndiaMART poll, email
  to lead, Google Ads.
- The same provider lead sent twice, including at the same time, creates one lead.
- The same phone from two sources within 24 hours dedupes; after 24 hours it behaves as the code says.
- Webhooks answer quickly and do no slow work in the request.
- Provider down, timeout, bad number: the worker retries, and the lead stays visibly stuck, not lost.
- Kill the worker mid-job and restart it: the job finishes and is not sent twice.
- Two workers at once do not double-send. Heartbeat goes stale and `/api/health/worker` reports it.

**First contact and qualification**
- Form lead gets a template first, with no Claude spend. No WhatsApp connected gives the visible
  `no_contactable_channel` failure. Pending and rejected templates behave as the code promises.
- Replies are classified HOT, WARM or COLD. Only HOT alerts the owner, and a classifier failure gives WARM.
- Replies respect the 24-hour window and the language setting. The AI quotes only owner-entered
  prices, and a different vertical's Business Profile changes its behaviour.
- Spam is screened from replies but remains visible. Fake and unreachable numbers are flagged.

**The owner on WhatsApp**
- `won`, `lost`, `called`, `snooze`, `relay`, `ai on`, plus malformed commands and commands from a
  number that is not the owner.
- Nudges repeat every 30 minutes and stop once handled. Owner number equal to business number falls
  back to email.
- STOP creates a per-org OptOut and every later send is blocked.
- Human takeover: dashboard reply and relay pause the AI on that lead only. Resume works, hand-back
  fires after the timeout, and reminders return.
- Follow-ups, appointment reminders, daily agenda and warm digest fire once each, at the right time.

**Tenants and agencies**
- Org A cannot read or change org B's data through any route, action, export, report or webhook.
- An unknown inbound number fails closed. An agency manages only its own clients, archived clients
  reject writes, and seat limits hold.
- An agency's own Leads excludes client leads where the code says so.

**Billing**
- Trial limits, trial slots, trial expiry, soft-gates that pause outreach but keep the lead, and
  fair-use limits.
- Razorpay webhook: bad signature rejected, duplicate event ignored, plan read from notes and never
  from the client body. The pull safety net activates a paying customer whose webhook was missed.

**Security**
- Every webhook with a missing or wrong signature or token is rejected. Gupshup callback token works.
- A public ingest key alone gives nothing beyond lead intake. Rate limits work.
- Stored tokens are encrypted. Logs and error responses contain no secrets.
- Every dashboard page and API route without a session is denied, except the intended public ones.
  Build this list from the filesystem so no route is missed. Report share tokens work and can be revoked.

**Other features**
Booking, CSV export (including formula injection), analytics numbers against hand-counted rows, team
invitations, client deletion, and key rotation.

Also try messy input: Hindi and emoji names, phone formats, empty and very long fields, and script tags.

## Phase 4: Live site, read-only

Against `https://velolead.in`, use only `npm run smoke` in its read-only check mode, GET requests, and
POSTs with deliberately bad signatures that must be rejected. Do not send a lead.

- Report HTTP codes, `/api/health`, and `/api/health/worker`.
- Measure cold-start time, and state what it means for a lead arriving while the service sleeps.
- Check the signup, sign-in, pricing, privacy and terms pages.
- Confirm from the code and `render.yaml` whether web is on a sleeping plan and whether the worker
  depends on my laptop. List env names the code reads that the Render config does not declare, and
  check the `RAZORPAY_PLAN_*` names. Report names only, never values.

## Phase 5: The screens

Playwright is not installed. Do not add it to the repo. If a browser tool is available, go through
signup to client ready on the local app, at desktop and phone width. If login blocks you, move that
path to my checklist. Do not mark a screen as passed from reading its code.

## Phase 6: Are we telling the truth

Compare every promise an agency or client reads with the code, plus current official Meta and Gupshup
docs, in the landing page, `/settings/channels`, onboarding, `OBJECTIONS.md`, and `FIRST_CUSTOMER.md`.
Mark each TRUE, FALSE, or UNVERIFIED, with a source. Start with these:

- "3 minutes" setup, "under 60s" response, trial length and price.
- Meta message cost and the monthly estimates on the connect screen.
- "Nothing here needs Meta approval" in the Gupshup setup guide, since templates need Meta's approval.
- The "Keep my existing number" option on the Meta path: can a client actually start coexistence
  through Velolead today?
- Any screen implying an owner can reply from their phone on the Gupshup path.
- The current state of Gupshup coexistence, and whether a number deleted from the app can ever return.

## Rules for the report

- **PASS** means you ran it now and saw the evidence. Reading the code is not a PASS.
- **FAIL** includes the exact reproduction, root cause, `file:line`, and suggested smallest fix.
- **NOT RUN** includes the reason. Never hide a skipped test, and never assume a result.
- Rank failures: **BLOCKER** (a lead lost, cross-tenant data, wrong money, a false promise),
  **HIGH**, **MEDIUM**, **LOW**.

## What to give me

Write both files outside the repo in your scratchpad, and give me their full paths.

**1. `TEST_REPORT.md`**
1. The verdict in five lines: can I put an agency's client on this today, and what must happen first?
2. Blockers, in the order to fix them.
3. A table of every test: area, test, result, evidence.
4. The false or unverified promises from Phase 6.
5. Everything NOT RUN, and why.
6. Doc disagreements, and tests that prove nothing.

**2. `MY_CHECKLIST.md`**, only what you truly could not do yourself. Try it yourself first. Order it so
each item builds on the one before. Each item must have:
- what to do, click by click, starting from the exact URL or screen
- what I should see if it passes, and what a failure means
- what it costs, how long it takes, and what I need in hand
- a blank `Result: ____`

Check whether each of these still needs me, then add any others you find:
- Incognito agency walkthrough: signup, add client, fill settings, copy snippet. Note every pause.
- Website snippet on a blank page: lead lands in that client only.
- Real email arrival: test send and team invite.
- One-number guard on a real client.
- Gupshup sandbox loop: real phone enquiry, Hinglish reply, score, HOT alert, `won`.
- Spam screening, with a message like a recharge offer.
- Razorpay: pay ₹1,499 myself, confirm activation, then refund and cancel.
- Render: the live env values and plan, viewed on the dashboard.
- First template message to a form lead on a real approved number. This path has never run in
  production and is the one sold most, so mark it clearly as the first client pilot if it must wait.
- Business-owned tasks: Udyam, Meta Business Verification, and Tech Provider. List them as dependencies
  with no invented dates.

End with: what you tested, what you could not test, and the single next thing I should do.

# Velolead — Production Readiness

"Production-level" for a payments + multi-tenant app is part **code** and part
**operations**. This document is the honest split: what the codebase now enforces,
and what a human must still do before going live. Don't skip the **Blockers**.

---

## ✅ Hardened in code (done)

- **Fail-fast secret validation** ([src/lib/env.ts](src/lib/env.ts)) — the server
  refuses to boot in production if `TOKEN_ENCRYPTION_KEY` is the all-zeros dev
  default/not 64-hex, or `REPORT_SECRET` is the dev default/too short. Warns (not
  fatal) on missing Clerk/Razorpay keys and `http://` app URL. Skipped during
  `next build` so the build never fails for lack of runtime secrets.
- **Security headers** ([next.config.js](next.config.js)) — `X-Content-Type-Options`,
  `X-Frame-Options: SAMEORIGIN` (anti-clickjacking), `Referrer-Policy`,
  `Permissions-Policy`, `Strict-Transport-Security`; `poweredByHeader` disabled.
- **Demo route locked down** — `/design` returns 404 in production.
- **Search-indexing off** ([src/app/robots.ts](src/app/robots.ts)) — disallow all;
  the public `/report/[token]` page also sets `robots: noindex,nofollow`.
- **Global error boundaries** — branded [not-found.tsx](src/app/not-found.tsx),
  [error.tsx](src/app/error.tsx), and last-resort [global-error.tsx](src/app/global-error.tsx).
- **Reliability spine (pre-existing)** — webhooks verify HMAC on the raw body,
  insert the lead/event before any fallible work, enqueue to pg-boss with
  retry/backoff, and the Razorpay webhook is idempotent via `ProcessedWebhookEvent`.
- **Multi-tenancy (pre-existing)** — every query is `orgId`-scoped; agency access
  is gated by `requireAgencyAccess` verifying the parent-child link.

---

## 🚫 Blockers — must be done by a human before launch

These cannot be done in code and the app is **not safe to launch** without them.

1. **Generate & set production secrets** (Render/host env vars):
   ```
   TOKEN_ENCRYPTION_KEY   = <node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
   REPORT_SECRET          = <node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
   ```
   The server will refuse to boot without real values for these.
2. **Razorpay live mode**: switch from `rzp_test_*` to live keys, create the 6 live
   Plan IDs for the tiers you want SELF-SERVE, register the **live** webhook →
   set `RAZORPAY_WEBHOOK_SECRET`, and
   subscribe these events: `subscription.activated/charged/halted/cancelled/completed`.
   The ladder lives in [src/billing/planTiers.ts](src/billing/planTiers.ts) — Starter,
   Growth, Scale, then Agency 5/10/15/25/40. Each env var is
   `RAZORPAY_PLAN_<SLUG>_<MONTHLY|YEARLY>`. A tier with no plan id is NOT broken:
   it renders as "contact sales" instead of opening a checkout that 503s, so a
   launch can start with just `starter_monthly` + `agency5_monthly` +
   `agency10_monthly` and add the rest later.
3. **Clerk production instance**: production publishable + secret keys, configure the
   sign-in/up URLs and allowed origins for your domain.
4. **Database**: the shared Supabase DB is already BASELINED — do **NOT** run
   `prisma migrate deploy` / `prisma db push` (they conflict with the baselined
   history and can fail mid-deploy). Apply each additive migration SQL by hand:
   `npx prisma db execute --schema prisma/schema.prisma --file prisma/migrations/<dir>/migration.sql`
   (e.g. the latest `20260619_add_whatsapp_provider`), then `npx prisma generate`.
   Confirm the billing + WhatsApp `provider`/`providerConfig` columns exist. Take a
   baseline backup + enable automated backups.
5. **Legal pages**: a Privacy Policy and Terms of Service are **required by Razorpay**
   for activation, and by Meta for the Lead Ads app review. Add `/privacy` and `/terms`
   and link them from sign-up + footer.
6. **Worker process**: ensure `npm run start:worker` runs as a *separate persistent
   process* (Render background worker), not on the web dyno. Without it, no lead is
   ever processed. `start:worker` runs `tsx worker/index.ts` (NOT `tsx watch`, which
   is the dev-only `npm run worker`).
7. **Set `NEXT_PUBLIC_APP_URL`** to the real `https://` domain (used in webhook URLs,
   report links, OAuth redirects).

---

## ⚠️ Strongly recommended before scale

- **Error monitoring**: wire Sentry (or similar) into `error.tsx` / `global-error.tsx`
  and the worker. Right now errors only hit `console`/the logger.
- **Uptime + health checks**: point a monitor at `/api/health` (web + DB liveness).
  **You MUST also point a separate external uptime check at `/api/health/worker`** and
  alert on any non-200 — the worker runs as its own process and a dead worker silently
  strands every lead at INGESTED/JOB_QUEUED. The worker writes a heartbeat every ~30s
  (see `src/core/health/workerHeartbeat.ts`); `/api/health/worker` returns **503** once
  the heartbeat is older than ~90s. The host won't necessarily restart or page on its own,
  so this external check is what actually surfaces a worker outage. A clean fatal in the
  worker also emits a distinct Sentry event labeled `alert: "worker-down"`, but a hard
  kill (SIGKILL/OOM) won't — the heartbeat probe is the reliable detector for that case.
- **Rate limiting** on public endpoints (`/api/webhooks/inbound/[key]`, `/api/widget/[key]`,
  `/api/replies/*`). The stack intentionally avoids Redis; options: host-level (Render/
  Cloudflare) rate limits, or a Postgres-backed token bucket. Ingestion is already
  idempotent, so this is abuse/cost protection, not correctness.
- **Content-Security-Policy**: intentionally omitted from `next.config.js` because
  Clerk, Razorpay `checkout.js`, and the Facebook SDK need allow-listed sources and
  inline styles are used throughout. Build a CSP with `script-src`/`frame-src` for
  those origins and test the full checkout + OAuth flows before enabling.
- **Razorpay signature on `/api/replies/*`**: confirm MSG91/WhatsApp inbound reply
  webhooks verify provider signatures (Meta WA already verifies `x-hub-signature-256`;
  audit the SMS path).
- **Secret rotation runbook**: rotating `TOKEN_ENCRYPTION_KEY` makes previously-encrypted
  Meta tokens undecryptable — document a re-auth flow before rotating.

---

## 🧪 Pre-launch verification

- [ ] `npm run build` succeeds with production env vars set
- [ ] `npx tsc --noEmit` clean (CI gate)
- [ ] End-to-end: connect a Meta page → submit a test lead → auto-response sent < 60s
- [ ] Razorpay **test** checkout → webhook → subscription flips to `ACTIVE`; replay the
      same event ID and confirm it's ignored (idempotency)
- [ ] Cancel subscription → `subscription.cancelled` webhook → access gated to `/billing`
- [ ] Share a `/report/[token]` link in an incognito window (no login) and confirm it loads
- [ ] Confirm a second org cannot see the first org's leads (tenant isolation)

---

## 📋 Nice-to-have backlog (not launch blockers)

- Local invoice/payment ledger table (invoices currently fetched live from Razorpay).
- In-app team-invite flow (today: share the sign-up link; assignment via lead detail).
- Voice (Exotel) + WhatsApp voice-note features — not built; planned for V2.
- Accessibility audit (keyboard nav, focus rings, screen-reader labels on icon buttons).
- Automated test suite (unit for `core/`, integration for webhooks).

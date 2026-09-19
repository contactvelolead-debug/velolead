import { z } from "zod";

// Validated at process startup. Missing required vars crash immediately with a
// clear message rather than a runtime error deep in a request handler.
const schema = z.object({
  // ── Database (required) ──────────────────────────────────────────────────
  DATABASE_URL: z.string().url(),

  // ── Clerk ────────────────────────────────────────────────────────────────
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().default(""),
  CLERK_SECRET_KEY: z.string().default(""),
  // NOTE: no CLERK_WEBHOOK_SECRET — there is no Clerk webhook route in this app
  // (user/org provisioning happens just-in-time in auth/currentUser.ts instead).

  // ── Anthropic ────────────────────────────────────────────────────────────
  ANTHROPIC_API_KEY: z.string().default(""),

  // ── Resend ───────────────────────────────────────────────────────────────
  RESEND_API_KEY: z.string().default(""),
  RESEND_FROM_EMAIL: z.string().default(""),
  // Signing secret of the Resend "email.received" webhook (starts with whsec_).
  // Email-to-Lead through Resend Inbound arrives at /api/webhooks/resend-inbound,
  // which rejects every delivery without it (fail closed).
  RESEND_WEBHOOK_SECRET: z.string().default(""),

  // (No MSG91/SMS vars: leads are messaged over WhatsApp only — see src/messaging.)

  // ── Meta Lead Ads ────────────────────────────────────────────────────────
  META_APP_ID:            z.string().default(""),  // public app ID (used in OAuth URL)
  META_APP_SECRET:        z.string().default(""),  // used for HMAC verification
  META_VERIFY_TOKEN:      z.string().default(""),  // set when subscribing webhook
  META_PAGE_ACCESS_TOKEN: z.string().default(""),  // dev fallback; prod tokens live in DB

  // ── Token encryption at rest ──────────────────────────────────────────────
  // Must be exactly 64 hex chars (32 bytes = AES-256).
  // Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  // Default is all-zeros (dev only — NEVER ship all-zeros to production).
  // Validated HERE, not just in the production guard below: a malformed key in
  // development passes schema parsing and then throws "Invalid key length" deep
  // inside the first encrypt/decrypt call, which reads as a crypto bug rather
  // than a typo in .env.local. Failing at startup names the real problem.
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "TOKEN_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes for AES-256)")
    .default("0".repeat(64)),

  // ── WhatsApp Cloud API (Meta — same app as Lead Ads) ─────────────────────
  // Phone Number ID: Meta → WhatsApp → Getting Started → Phone Number ID
  WHATSAPP_PHONE_NUMBER_ID:    z.string().default(""),
  // Permanent system-user token from Meta Business Manager (never expires)
  WHATSAPP_ACCESS_TOKEN:       z.string().default(""),
  // Pre-approved template for lead auto-reply ({{1}} = lead name)
  WHATSAPP_LEAD_TEMPLATE_NAME: z.string().default("velolead_lead_reply"),
  // Optional dedicated follow-up template ({{1}} = lead name). When unset,
  // follow-ups over WhatsApp reuse the lead-reply template above.
  WHATSAPP_FOLLOWUP_TEMPLATE_NAME: z.string().default(""),
  // Pre-approved template for owner hot-lead alert ({{1}} = name, {{2}} = phone)
  WHATSAPP_OWNER_TEMPLATE_NAME: z.string().default("velolead_owner_alert"),
  // BCP-47 language code that matches the approved template language
  WHATSAPP_TEMPLATE_LANGUAGE:  z.string().default("en"),
  // Owner's WhatsApp number (with country code, no +): 919876543210
  OWNER_WHATSAPP_NUMBER:       z.string().default(""),

  // ── Gupshup partner (1-click WhatsApp embedded signup) ───────────────────
  // Velolead's PARTNER (ISV/Tech Provider) login on Gupshup. Used SERVER-SIDE only
  // to create a per-customer WABA app, generate the embedded-signup link, set the
  // inbound callback, and fetch each app's API key. When EITHER is unset, the
  // "Connect WhatsApp (1-click)" button is hidden and orgs use the manual paste
  // form (Advanced) instead — so the app is fully functional without a partner acct.
  GUPSHUP_PARTNER_EMAIL:    z.string().default(""),
  GUPSHUP_PARTNER_PASSWORD: z.string().default(""),
  // Partner API base (override only for sandbox/testing). Production default below.
  GUPSHUP_PARTNER_API_BASE: z.string().default("https://partner.gupshup.io/partner"),

  // ── Razorpay ─────────────────────────────────────────────────────────────
  // dashboard.razorpay.com → Settings → API Keys  (use test keys for dev)
  RAZORPAY_KEY_ID:     z.string().default(""),
  RAZORPAY_KEY_SECRET: z.string().default(""),
  // dashboard.razorpay.com → Settings → Webhooks → Secret
  RAZORPAY_WEBHOOK_SECRET: z.string().default(""),
  // Razorpay Plan IDs — create once in dashboard (or via API) and paste here.
  // dashboard.razorpay.com → Subscriptions → Plans → Create Plan
  // One per tier in planTiers.ts, named RAZORPAY_PLAN_<SLUG>_<CYCLE>. All default
  // to "" — an unconfigured tier shows as "contact sales" rather than opening a
  // checkout that 503s, so a tier can exist in the ladder before its Razorpay
  // plan does.
  RAZORPAY_PLAN_STARTER_MONTHLY: z.string().default(""),
  RAZORPAY_PLAN_STARTER_YEARLY:  z.string().default(""),
  RAZORPAY_PLAN_GROWTH_MONTHLY:  z.string().default(""),
  RAZORPAY_PLAN_GROWTH_YEARLY:   z.string().default(""),
  RAZORPAY_PLAN_SCALE_MONTHLY:   z.string().default(""),
  RAZORPAY_PLAN_SCALE_YEARLY:    z.string().default(""),
  // Agency tier. While these are unset the billing UI shows "contact sales" and
  // agency mode is provisioned by hand; set them and it becomes fully self-serve.
  RAZORPAY_PLAN_AGENCY3_MONTHLY:  z.string().default(""),
  RAZORPAY_PLAN_AGENCY3_YEARLY:   z.string().default(""),
  RAZORPAY_PLAN_AGENCY5_MONTHLY:  z.string().default(""),
  RAZORPAY_PLAN_AGENCY5_YEARLY:   z.string().default(""),
  RAZORPAY_PLAN_AGENCY10_MONTHLY: z.string().default(""),
  RAZORPAY_PLAN_AGENCY10_YEARLY:  z.string().default(""),
  RAZORPAY_PLAN_AGENCY15_MONTHLY: z.string().default(""),
  RAZORPAY_PLAN_AGENCY15_YEARLY:  z.string().default(""),
  RAZORPAY_PLAN_AGENCY25_MONTHLY: z.string().default(""),
  RAZORPAY_PLAN_AGENCY25_YEARLY:  z.string().default(""),
  RAZORPAY_PLAN_AGENCY40_MONTHLY: z.string().default(""),
  RAZORPAY_PLAN_AGENCY40_YEARLY:  z.string().default(""),

  // ── Shareable reports ────────────────────────────────────────────────────
  // Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  // Default is dev-only — set a real secret in production.
  REPORT_SECRET: z.string().default("dev-report-secret-change-in-production"),

  // ── Sentry (error monitoring) ─────────────────────────────────────────────
  // sentry.io → Project → Settings → Client Keys (DSN).
  // Unset = console-only reporting (app + worker still boot normally).
  SENTRY_DSN: z.string().default(""),
  // Deployment tag (e.g. "production", "staging"). Defaults to NODE_ENV when unset.
  SENTRY_ENVIRONMENT: z.string().default(""),
  // Release identifier (e.g. git SHA) for grouping; the process (web/worker) is
  // appended automatically. Optional.
  SENTRY_RELEASE: z.string().default(""),

  // ── Worker ─────────────────────────────────────────────────────────────────
  // pg-boss concurrency per lead-processing job handler (teamSize/teamConcurrency).
  // Work is almost all I/O wait (Graph/Claude/WhatsApp HTTP), so this can rise
  // well above the old hardcoded 5. Raise for bursty volume; run a second worker
  // process for horizontal scale (pg-boss coordinates via Postgres).
  // NOTE the preprocess: a var that is PRESENT BUT BLANK (the easiest mistake to
  // make in the Render dashboard — add the key, forget the value) would otherwise
  // coerce "" → 0, fail .min(1), and crash BOTH the web service and the worker at
  // boot. Blank/whitespace is therefore treated as "not set" and falls back to the
  // default, exactly like omitting the key.
  WORKER_TEAM_SIZE: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number().int().min(1).default(15),
  ),

  // ── Inbound webhook secret ───────────────────────────────────────────────
  // Two jobs. (1) Inbound email deliveries carry no provider signature, so they are
  // gated on this shared secret in the URL or a header. (2) It signs every org's
  // Gupshup callback URL (src/lib/gupshupCallbackAuth.ts). Without it those
  // endpoints reject every request (fail closed). Do NOT rotate it once live:
  // every connected Gupshup app's callback URL would stop working. Generate:
  //   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  INBOUND_REPLY_SECRET: z.string().default(""),

  // ── Email-to-Lead inbox ──────────────────────────────────────────────────
  // Domain for per-org lead-forwarding addresses (e.g. <key>@inbound.velolead.in).
  INBOUND_EMAIL_DOMAIN: z.string().default("inbound.velolead.in"),

  // ── App ──────────────────────────────────────────────────────────────────
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  SALESPERSON_ALERT_EMAIL: z.string().default(""),

  // ── Inbound tenant safety (multi-tenant) ─────────────────────────────────
  // DEV ONLY. When the inbound WhatsApp tenant can't be resolved from the business
  // phone_number_id, allow the legacy cross-org lead disambiguation guess. OFF by
  // default → the route FAILS CLOSED (logs + drops) so an inbound reply can never
  // attach to the wrong tenant in production. Set to "true"/"1" only in single-tenant
  // dev/shared-number setups. (Not z.coerce.boolean — that treats "false" as true.)
  ALLOW_CROSS_ORG_INBOUND_FALLBACK: z
    .string()
    .default("")
    .transform((v) => v === "true" || v === "1"),
});

export const env = schema.parse(process.env);
export type Env = z.infer<typeof schema>;

// ── Production safety guard ──────────────────────────────────────────────────
// Some defaults are SILENTLY INSECURE in production:
//   • TOKEN_ENCRYPTION_KEY all-zeros  → Meta page tokens are effectively unencrypted at rest
//   • REPORT_SECRET dev default       → anyone can forge a report token for ANY org's data
// Refuse to boot a production server when these are at their dev defaults.
//
// We skip this during `next build` (NEXT_PHASE === 'phase-production-build') so the
// build step never fails for lack of runtime secrets — the check runs once when the
// serving process starts, and again per cold start on serverless.
const DEV_TOKEN_KEY    = "0".repeat(64);
const DEV_REPORT_SECRET = "dev-report-secret-change-in-production";

function assertProductionConfig(): void {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const fatal: string[] = [];
  const warn:  string[] = [];

  // ── Hard failures — silently insecure at default ──────────────────────────
  if (env.TOKEN_ENCRYPTION_KEY === DEV_TOKEN_KEY)
    fatal.push("TOKEN_ENCRYPTION_KEY is the all-zeros dev default (Meta tokens would be unencrypted at rest)");
  if (!/^[0-9a-fA-F]{64}$/.test(env.TOKEN_ENCRYPTION_KEY))
    fatal.push("TOKEN_ENCRYPTION_KEY must be 64 hex chars (32 bytes for AES-256)");
  if (env.REPORT_SECRET === DEV_REPORT_SECRET || env.REPORT_SECRET.length < 24)
    fatal.push("REPORT_SECRET is the dev default or too short (public report tokens could be forged)");
  // NEXT_PUBLIC_APP_URL is not cosmetic: it builds the lead-intake URL, the widget
  // snippet and the webhook URLs we hand to CUSTOMERS, plus shareable report links.
  // Left at the localhost default in production, every one of those is silently
  // broken for every customer — so refuse to boot rather than ship dead URLs.
  if (/localhost|127\.0\.0\.1|\[::1\]/i.test(env.NEXT_PUBLIC_APP_URL))
    fatal.push(
      `NEXT_PUBLIC_APP_URL is "${env.NEXT_PUBLIC_APP_URL}" in production — it must be your live ` +
        "https:// URL, or every intake/webhook/report link shown to customers points at localhost",
    );

  // ── Warnings — app degraded but not insecure ──────────────────────────────
  // Fails SILENTLY, which is why it is called out first: without a key the
  // classifier's fail-open path defaults every lead to "warm", so nothing is ever
  // HOT, no owner alert ever fires, and no lead is ever screened or booked. Leads
  // are still captured and auto-replied to, so the product LOOKS alive.
  if (!env.ANTHROPIC_API_KEY)
    warn.push("ANTHROPIC_API_KEY is unset — leads will never be classified, so NO hot-lead alert will ever fire");
  if (!env.CLERK_SECRET_KEY)        warn.push("CLERK_SECRET_KEY is unset — authentication will not work");
  if (!env.RAZORPAY_WEBHOOK_SECRET) warn.push("RAZORPAY_WEBHOOK_SECRET is unset — all billing webhooks will be rejected");
  if (!env.RAZORPAY_KEY_SECRET)     warn.push("RAZORPAY_KEY_SECRET is unset — checkout & cancellation will fail");
  if (env.NEXT_PUBLIC_APP_URL.startsWith("http://"))
    warn.push("NEXT_PUBLIC_APP_URL is http:// in production — use https://");
  // Set in production it does nothing (resolveWaTransport refuses it there), but
  // someone setting it clearly EXPECTS a fallback. Say plainly that there is none.
  if (env.WHATSAPP_PHONE_NUMBER_ID || env.WHATSAPP_ACCESS_TOKEN)
    warn.push(
      "WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN are set — these are a DEV-ONLY shared number and are ignored in production. " +
      "Every org messages from its own connected number; one with no working credentials fails visibly instead of borrowing yours",
    );
  if (!env.RESEND_WEBHOOK_SECRET)
    warn.push("RESEND_WEBHOOK_SECRET is unset — Email-to-Lead via Resend Inbound rejects every delivery, so forwarded Facebook/portal lead emails will not arrive");
  if (!env.SENTRY_DSN)
    warn.push("SENTRY_DSN is unset — runtime errors will only go to the console (no Sentry)");
  if (!env.INBOUND_REPLY_SECRET)
    warn.push("INBOUND_REPLY_SECRET is unset — the SMS & email reply webhooks will reject ALL requests (fail closed); inbound SMS/email replies will not be processed");
  // Promoted from a warning to a hard failure: this flag lets an inbound reply
  // whose business number we cannot match be guessed onto SOME org — i.e. one
  // customer's lead conversation landing in another customer's dashboard. That
  // is a tenant breach, not a degraded feature, and a warning in a log nobody
  // reads is not a safeguard. Dev keeps it (this whole function is skipped when
  // NODE_ENV !== "production").
  if (env.ALLOW_CROSS_ORG_INBOUND_FALLBACK)
    fatal.push(
      "ALLOW_CROSS_ORG_INBOUND_FALLBACK is ON in production — an inbound WhatsApp reply with an " +
        "unrecognised business number could attach to the WRONG tenant. Unset it.",
    );

  if (warn.length) {
    // eslint-disable-next-line no-console
    console.warn("[env] production config warnings:\n  - " + warn.join("\n  - "));
  }
  if (fatal.length) {
    throw new Error(
      "[env] refusing to start — insecure production configuration:\n  - " +
        fatal.join("\n  - ") +
        "\nGenerate secrets with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
}

assertProductionConfig();

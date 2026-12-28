# Build: Meta Embedded Signup + existing-number onboarding

You are working on Velolead. Read `CLAUDE.md` first and follow "How we work": small testable
steps. After each step, explain what you built and how I test it, then STOP until I confirm.
Explain in simple Hinglish. I am a solo non-specialist founder and I check claims, so verify
against the code and Meta's docs. Say plainly when something is an inference or unverified.

## Why this exists

Agencies will not ask their clients to buy a new SIM, so the launch path is the client's EXISTING
WhatsApp Business app number, kept on their phone (Meta "coexistence"). That only works through
Meta Embedded Signup, which needs Velolead to be a Meta Tech Provider. Meta's Tech Provider App
Review requires videos of (1) a message sent from the app and (2) the app creating a template.

Sequence outside the code: Udyam -> Meta Business Verification -> App Review -> Tech Provider.
Velolead's business document is still pending, so build now and test as far as Meta allows. On the
day verification lands, launch should need config only, not development.

## Verified on 1 Nov 2026 (re-check anything you depend on)

Already there, extend rather than rebuild:
- `src/app/api/replies/whatsapp/route.ts`: verifies signatures with Velolead's `META_APP_SECRET`
  and handles `messages` and `smb_message_echoes`. It finds the tenant by `phone_number_id`.
- `src/messaging/whatsapp/providers/metaCloud.ts`: Meta send path.
- `WhatsAppAccount` in `prisma/schema.prisma`: `phoneNumberId`, `wabaId`, `accessTokenEnc`
  (encrypted via tokenCrypto), `provider`, `providerConfig`, `mode` ("cloud_api" | "coexistence"),
  `templates`, `templateLanguage`, `status` ("connected" | "needs_reconnect").
- `src/messaging/whatsapp/defaultTemplates.ts`: the one source of template copy, with
  CORE_TEMPLATE_KEYS and BOOKING_TEMPLATE_KEYS. Read its header before touching readiness.
- `src/messaging/whatsapp/providers/gupshupOnboarding.ts`: existing template submission for
  Gupshup (UTILITY/TEXT). Follow its patterns.
- `src/app/(dashboard)/settings/channels/` (`actions.ts`, `WhatsAppConnect.tsx`): connect UI.

Gaps:
- No `FB.login`, code exchange, `subscribed_apps` or `register` for WhatsApp.
- No `smb_app_data` sync calls.
- `meta_cloud` never creates templates. `templatesPending()` and `bookingTemplatesApproved()` in
  `waCreds.ts` return "fine" for anything non-gupshup, so a first-lead template send would fail.
- No `account_update` handling. `history` and `smb_app_state_sync` are not handled either.

From Meta's docs, read 1 Nov 2026 (open them yourself before coding):
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5
- v2/v3 were deprecated 15 Oct 2026. v5 has a release date of 20 Oct 2026, and its session payload
  differs (`messaging_account_ids` replaces `waba_id`). Decide v4 or v5 from the docs, tell me why,
  and parse the session event defensively.
- The exchangeable code lives 30 seconds, so exchange it immediately, server to server only.
  `GET /oauth/access_token` with client_id, client_secret, code returns a business token.
- Then `POST /{waba_id}/subscribed_apps`, then `POST /{phone_number_id}/register` with a 6-digit
  pin. SKIP register for coexistence.
- Coexistence: extras `featureType: "whatsapp_business_app_onboarding"`, finish event
  `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, business app version 2.24.17 or higher. Webhook fields:
  `account_update`, `history`, `smb_app_state_sync`, `smb_message_echoes`.
- Sync: `POST /{phone_number_id}/smb_app_data` with `sync_type` `smb_app_state_sync`, then `history`.
  Each can run ONCE, within 24 hours of onboarding, otherwise the customer must redo the flow.
- `account_update` events to handle: `PARTNER_REMOVED`, `ACCOUNT_OFFBOARDED`, `ACCOUNT_RECONNECTED`.
- Unverified: whether the popup runs before business verification/App Review. The docs say app
  admins/developers can test with their own credentials, but also list Tech Provider status as a
  prerequisite. Find out by trying, and report what actually happens.

## Build order (one step at a time, STOP after each)

**Step 0: Graph version. ALREADY DONE on 1 Nov 2026, do not redo.** Every call now imports
`GRAPH_VERSION` (v26.0) from `src/lib/metaGraphVersion.ts`, and `tests/metaGraphVersion.test.ts`
guards it. Use that constant in everything you build.

**Step 1: Templates through the API (testable today).** Create the default templates on an org's
WABA with `POST /{waba_id}/message_templates`, using `defaultTemplates.ts` as the only copy source.
Must be idempotent (retries and "already exists" are not failures). Track approval status and make
readiness work for Meta orgs that WE provisioned, so first contact defers while templates are
pending instead of failing, and the lead is kept. Status updates: check the docs for the template
status webhook field, and poll as a fallback if that is the reliable route. Manually connected
meta_cloud orgs keep today's behaviour. CORE vs BOOKING rules in the `defaultTemplates.ts` header
are load-bearing. I test this with the free test number and WABA in my Meta developer app.

**Step 2: `account_update` and the unhandled fields.** Partner removed or offboarded: set
`needs_reconnect` and tell the owner clearly, because their leads are at risk. Reconnected: restore.
`history` and `smb_app_state_sync`: acknowledge 200 and do not treat their contents as new lead
messages (a synced old chat must never create a lead or trigger the AI). Sending to a
`needs_reconnect` org must fail visibly and keep the lead.

**Step 3: Embedded Signup button (new-number path first).** Client component with the FB SDK. A
server action or route exchanges the code, subscribes the app, registers the number, reads the
display number and upserts `WhatsAppAccount` for the correct org. It must work for an agency acting
on a client (`requireManagedOrg`) and for an org's own settings. Then it kicks off Step 1. Partial
failure (e.g. subscribe fails after exchange) must be resumable and visible, not silently half-done.
Hide the button unless the needed config is set, like the Facebook "Coming soon" source does.

**Step 4: Coexistence.** Run the same button with the coexistence extras, skip register, set
`mode: "coexistence"`, and run both sync calls from a durable job with retries inside the 24-hour
window. Record that each has been requested so it never runs twice. Tell the owner what stops
working on the phone per Meta's docs (broadcast lists, greeting/away messages etc.) and that the
client adds their own payment method in Meta.

**Step 5: Launch runbook.** A short doc with every env var, Meta dashboard setting (Facebook Login
for Business config, allowed domains, webhook fields), and the two App Review video scripts, so
launch day is config only.

## Hard rules

- A lead must never be dropped. Fail visibly, keep the lead, log an Event.
- Webhooks stay fast: verify, persist, enqueue, 200. No Graph calls in the request path. The token
  exchange is the exception, as it comes from a user action with a 30-second code.
- Multi-tenant: every query scoped to org, inbound fails closed, tenant resolved only from
  `phone_number_id`. Never trust an org id or WABA id from the client without checking access.
- Tokens only encrypted through tokenCrypto, never logged, never sent to the browser.
  `META_APP_SECRET` is server-only.
- Do not build: Gupshup one-click/partner work, Lite mode, UI polish. Do not remove the Gupshup path.
- Do not switch Render to paid or uncomment the worker in `render.yaml`. That is my decision.
- Production DB: I run migrations myself. The DB is baselined: never `migrate deploy` or `db push`.
  Give me the SQL for `prisma db execute`. Keep migrations additive and tell me to apply them BEFORE
  code that depends on them reaches `main`.
- Do not commit, push, stash or reset unless I ask. Another tab may share this folder. These are
  uncommitted and not yours to touch: `render.yaml`, `.gitignore`, `rest.txt`, and the Graph version
  change (`src/lib/metaGraphVersion.ts`, its test, `package.json`, and the 5 files importing it).
- New test files must be added to the explicit list in `package.json`'s `test` script, otherwise they
  never run. Run the suite and report real output.
- Never tell me or write in the UI that Velolead "needs a new SIM". Only the Gupshup path does.

Start with Step 1: first tell me your plan for it in a few lines, then build it.

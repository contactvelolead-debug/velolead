# Tonight — Clerk, Google, Razorpay, in order

Follow this top to bottom. Each part ends with a check that tells you it worked
before you move on. Nothing here needs a code change.

---

## The order, and why it is this order

| | Part | Blocks what |
|---|---|---|
| 1 | Clerk production + Google | Nobody can sign up on live keys until this is done |
| 2 | Razorpay KYC submitted | Takes 3–7 days at their end — **start it early, then carry on** |
| 3 | Razorpay plans + keys | Turns every "Talk to us" into a real checkout button |
| 4 | Paste into Render | Nothing takes effect until this |

⚠️ **Before you start Part 1**, know this: production Clerk has its own user
list. Your current accounts will not exist there. You sign up again, get a new
organisation with a fresh 7-day trial, and **must reconnect WhatsApp on it** —
app name, source number, API key. Five minutes, and all three are things you
already have.

---

# PART 1 — Clerk production

## 1.1 Create the instance

1. [dashboard.clerk.com](https://dashboard.clerk.com) → open the app
2. Instance dropdown at the top → **Create production instance**
3. Choose **Clone development settings**

## 1.2 Paths — these do NOT copy over

**Configure → Paths.** Set all four by hand:

```
Sign-in URL          /sign-in
Sign-up URL          /sign-up
After sign-in URL    /leads
After sign-up URL    /onboarding
```

Miss these and a signed-up user lands nowhere useful.

## 1.3 Turn off Facebook and X

**Configure → SSO connections** → Facebook **off**, X **off**.

In development Clerk lends you its own OAuth credentials. In production it stops.
A social button left on with no credentials behind it still renders — and errors
when somebody clicks it. That is worse than not having it.

## 1.4 Domain

**Configure → Domains** → add `velolead.in` → Clerk shows several CNAME records.

In Namecheap → `velolead.in` → **MANAGE → Advanced DNS** → **ADD NEW RECORD** for
each one:

- Type: **CNAME Record**
- Host: the prefix Clerk gives (just the prefix, not `.velolead.in`)
- Value: exactly what Clerk gives
- TTL: Automatic

⚠️ **Do not touch the two records already there** — `@` → `216.24.57.1` and
`www` → `velolead-web.onrender.com`. Those are Render's. These are additional.

Back in Clerk → **Verify**.

---

# PART 2 — Google sign-in

Free. About twenty minutes. Do it before switching Render to live keys, so the
site is never live with a broken button.

## 2.1 Get the redirect URI from Clerk FIRST

You cannot guess this value, so start here.

**Configure → SSO connections → Google**
- **Enable for sign-up and sign-in** → on
- **Use custom credentials** → on
- Clerk shows an **Authorized Redirect URI**. **Copy it. Keep the tab open.**

## 2.2 Google Cloud project

1. [console.cloud.google.com](https://console.cloud.google.com)
2. Project dropdown → **New Project** → name `Velolead` → Create
3. **Confirm that project is selected.** Creating credentials in the wrong
   project is the most common way this goes wrong.

## 2.3 Consent screen

**APIs & Services → OAuth consent screen**

- User type: **External**
- App name: `Velolead`
- Support email + developer contact: your email
- **Scopes: only `email`, `profile`, `openid`.** Nothing else — these are
  non-sensitive, which is what keeps you out of Google's review queue
- Save

## 2.4 The OAuth client

**APIs & Services → Credentials → + Create Credentials → OAuth client ID**

- Application type: **Web application**
- Name: `Velolead Web`

**Authorized JavaScript origins:**
```
https://velolead.in
https://www.velolead.in
```

**Authorized redirect URIs:** paste the value from step 2.1 — exactly, no slash
added or removed.

Create → copy the **Client ID** and **Client Secret**.

## 2.5 Back to Clerk

Paste both into the Google connection's custom-credential fields. Save.

## 2.6 🔴 Publish the consent screen

**OAuth consent screen → Publishing status → PUBLISH APP**

**This is the step that silently breaks everything if skipped.** A Google OAuth
app starts in **Testing** status, which serves only the 100 test users you list
by hand. A real agency owner signing in is simply refused.

Because you asked for non-sensitive scopes only, publishing does not put you
into Google's verification review.

## 2.7 Keys into Render

Clerk → **API Keys** (on the **production** instance) → copy both.

Render → `velolead-web` → **Environment**:
```
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = pk_live_...
CLERK_SECRET_KEY                  = sk_live_...
```

Save. Redeploy, about three minutes.

### ✅ Check
`https://velolead.in/sign-in` — the **"Development mode"** banner is gone, and
only **Google + Email** remain.

---

# PART 3 — Razorpay

> **Status, 15 September 2026:** account created as **Unregistered** (Razorpay's
> name for Individual), website details accepted, dashboard showing **live mode**.
> Test mode and live mode share nothing — not keys, not plans, not webhooks. Do the
> whole of 3.3–3.5 and the final check in **Test mode first**, then repeat in live.

## 3.1 Account and KYC — do this first, it waits on them

[dashboard.razorpay.com](https://dashboard.razorpay.com) → sign up with
`contact.velolead@gmail.com`

- **Business type: Individual.** Not Proprietorship — that one demands **two**
  registration documents (GST / Udyam / Shop & Establishment / IEC). Individual
  needs none.
- Documents: **PAN**, **Aadhaar**, **Axis account**. A personal savings account
  is accepted for an Individual account.
- **Display name: `Velolead`.** This is a separate field from your legal name,
  and it is what customers see at checkout. Your name goes in the legal field.
- Website: `https://velolead.in`

Your `/contact`, `/terms`, `/privacy` and `/refund` pages are already filled and
live — that is what they check.

**Submit, then carry on.** Test-mode keys work immediately; live keys need their
verification, up to 3 working days.

## 3.2 Enable Subscriptions

Left menu → **Payment Products → Subscriptions**. Activate if it is not already.

## 3.3 Create six plans

**Subscriptions → Plans → + New Plan**, six times.

⚠️ **A plan cannot be edited or deleted once created.** Get the amount right the
first time.

| Plan Name | Billing Amount | Billing Frequency | Interval |
|---|---|---|---|
| `Starter Monthly` | `1499` | Monthly | 1 |
| `Growth Monthly` | `3499` | Monthly | 1 |
| `Scale Monthly` | `6999` | Monthly | 1 |
| `Agency 3 Monthly` | `8499` | Monthly | 1 |
| `Agency 5 Monthly` | `13999` | Monthly | 1 |
| `Agency 10 Monthly` | `25999` | Monthly | 1 |

Each one gives you a **Plan ID** like `plan_XXXXXXXXXXXX`. Copy all six.

These six are every price on the public home page that someone can reasonably
buy without a conversation, and **Agency 3 is the agency entry point** — the one
an agency is most likely to pick first. Agency 15, 25, 40 and all yearly plans
can wait: any tier without a plan id shows **"Talk to us"** instead of a checkout
button — a safe, deliberate fallback, not a bug.

The amounts must match `src/billing/planTiers.ts` exactly. The home page reads
its prices from there, so a plan created at a different amount means the public
price and the charged price disagree.

## 3.4 API keys

**Account & Settings → API Keys → Generate Key**

⚠️ **The Key Secret is shown exactly once.** Copy both before closing that
dialog. Lose it and you must regenerate, which kills the old pair.

Test mode gives `rzp_test_…` immediately. Live keys come after verification.

## 3.5 Webhook

**Account & Settings → Webhooks → Add New Webhook**

**URL:**
```
https://velolead.in/api/webhooks/razorpay
```

**Secret** — generate one:
```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Tick exactly these six events** — these are the ones the code maps to a
subscription status:
```
subscription.activated
subscription.charged
subscription.halted
subscription.cancelled
subscription.completed
subscription.expired
```

This webhook is the **only** thing treated as proof of payment. A browser
redirect is not — a customer can close the tab while the payment succeeds. The
plan switch and the promotion to agency mode both happen here.

---

# PART 4 — The block to paste into Render

Render → `velolead-web` → **Environment**. Render accepts a pasted block of
`KEY=value` lines — fill the right-hand side and paste the whole thing.

```
RAZORPAY_KEY_ID=rzp_test_XXXXXXXXXXXXXX
RAZORPAY_KEY_SECRET=XXXXXXXXXXXXXXXXXXXXXXXX
RAZORPAY_WEBHOOK_SECRET=XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
RAZORPAY_PLAN_STARTER_MONTHLY=plan_XXXXXXXXXXXX
RAZORPAY_PLAN_GROWTH_MONTHLY=plan_XXXXXXXXXXXX
RAZORPAY_PLAN_SCALE_MONTHLY=plan_XXXXXXXXXXXX
RAZORPAY_PLAN_AGENCY3_MONTHLY=plan_XXXXXXXXXXXX
RAZORPAY_PLAN_AGENCY5_MONTHLY=plan_XXXXXXXXXXXX
RAZORPAY_PLAN_AGENCY10_MONTHLY=plan_XXXXXXXXXXXX
```

### Where each value comes from

| Variable | Where |
|---|---|
| `RAZORPAY_KEY_ID` | Step 3.4 → **Key Id** |
| `RAZORPAY_KEY_SECRET` | Step 3.4 → **Key Secret** (shown once) |
| `RAZORPAY_WEBHOOK_SECRET` | Step 3.5 → the string you generated |
| `RAZORPAY_PLAN_STARTER_MONTHLY` | Step 3.3 → Starter Monthly's Plan ID |
| `RAZORPAY_PLAN_GROWTH_MONTHLY` | Step 3.3 → Growth Monthly's Plan ID |
| `RAZORPAY_PLAN_SCALE_MONTHLY` | Step 3.3 → Scale Monthly's Plan ID |
| `RAZORPAY_PLAN_AGENCY3_MONTHLY` | Step 3.3 → Agency 3 Monthly's Plan ID |
| `RAZORPAY_PLAN_AGENCY5_MONTHLY` | Step 3.3 → Agency 5 Monthly's Plan ID |
| `RAZORPAY_PLAN_AGENCY10_MONTHLY` | Step 3.3 → Agency 10 Monthly's Plan ID |

⚠️ **The names must be exact.** The app looks each one up by name. A typo does
not throw — that tier just shows "contact sales" forever, which is the hardest
kind of mistake to notice.

**Save → redeploy, about three minutes.**

---

# The final check

1. `https://velolead.in/billing`
2. Starter, Growth, Scale, Agency 3, Agency 5 and Agency 10 now show
   **"Choose …"** buttons; every other tier still says "Talk to us"
3. Click **Choose Agency 3** → Razorpay checkout opens
4. Pay with the test card: **`4111 1111 1111 1111`**, any future expiry, any CVV
5. Back in the app the plan reads **ACTIVE**
6. The **Agency** tab is live — the webhook promoted the org

**That is the entire money path, proven, before a single rupee is real.**

If it sticks on "Payment processing", the webhook did not arrive: Razorpay →
Webhooks → your endpoint → **delivery logs** show exactly what the app answered.

---

# When activation clears (3–7 days)

Test and live modes share nothing — not keys, not plans.

1. Switch the dashboard to **Live mode**
2. Generate live API keys
3. Create the same six plans again in live mode, at the same amounts
4. Point the webhook at live and note its secret
5. Replace all nine values in Render (key id, key secret, webhook secret, six plan ids)

Everything else stays as it is.

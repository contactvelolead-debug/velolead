# Razorpay — the whole setup, once

Everything here is one-time. Do it in this order; a couple of the steps cannot be
undone easily, and one of them shows you a secret exactly once.

---

## Before you start: what actually gates what

| | Needs | Time |
|---|---|---|
| **Test mode keys** | Nothing. Available the moment you sign up. | now |
| **Live mode keys** | Website details submitted **and verified** by Razorpay | up to 3 working days |
| **Taking real money** | Full KYC/activation | 3–7 working days |

So: **start the KYC today**, and build everything else against test mode while it
is being reviewed. Nothing about the trial needs Razorpay — the first 15 agencies
get seven free days with no card, so payments are not on the critical path for
outreach. They are on the critical path for the first agency that says yes.

---

## Step 1 — Account and KYC

1. [dashboard.razorpay.com](https://dashboard.razorpay.com) → sign up with
   `contact.velolead@gmail.com`
2. Business type: **Individual** — not Proprietorship. Individual needs no
   business registration proof at all; Proprietorship demands **two** documents
   (GST / Udyam / Shop & Establishment / IEC), which you do not have and do not
   need.
3. Documents: **PAN**, **Aadhaar**, and your **Axis account** details.
   A personal savings account is accepted for an Individual account.
4. **Business name / display name: `Velolead`.**
   This is the name customers see at checkout — it does not have to be your legal
   name. Your own name goes in the legal field; `Velolead` goes in the display
   field. That is how the customer sees "Velolead" and not your name.
5. Website: `https://velolead.in`

Razorpay will ask for a live, reachable website with certain pages. This is why
`/contact`, `/terms`, `/privacy` and `/refund` exist in the app — **and why the
placeholders in `/contact` must be filled before you submit.** An empty contact
page is a common activation rejection.

---

## Step 2 — Enable Subscriptions

Dashboard → left menu → **Payment Products → Subscriptions**

If it is not already on, activate it here. Velolead bills recurring plans, so
one-time payments alone are not enough.

---

## Step 3 — Create the plans

Dashboard → **Subscriptions → Plans → Create Plan**, once per tier.

Start with three. The rest can wait — a tier with no plan id shows as "contact
sales" in the app rather than breaking.

| Plan name | Amount | Billing cycle |
|---|---|---|
| Starter Monthly | ₹1,499 | Monthly |
| Agency 5 Monthly | ₹13,999 | Monthly |
| Agency 10 Monthly | ₹25,999 | Monthly |

Notes that matter:

- Enter the amount **in rupees** in the dashboard; Razorpay stores paise itself.
- Billing frequency **Monthly**, interval **1**.
- After creating each plan you get a **Plan ID** that looks like
  `plan_XXXXXXXXXXXX`. **Copy each one** — that is what goes into the app.

---

## Step 4 — API keys

Dashboard → **Account & Settings → API Keys → Generate Key**

⚠️ **The Key Secret is shown exactly once.** Copy both values into a safe place
before closing that dialog. If you lose the secret you must regenerate the pair,
and regenerating invalidates the old one.

- Test mode keys: available immediately, prefixed `rzp_test_`
- Live mode keys: only after your website details are verified, prefixed `rzp_live_`

Use test keys until activation completes, then swap.

---

## Step 5 — Webhook

Dashboard → **Account & Settings → Webhooks → Add New Webhook**

**Webhook URL**
```
https://velolead.in/api/webhooks/razorpay
```

**Secret** — type any long random string. Generate one with:
```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Keep it; it goes into `RAZORPAY_WEBHOOK_SECRET`.

**Events to tick — exactly these six**, because these are the ones the code maps
to a subscription status:

```
subscription.activated
subscription.charged
subscription.halted
subscription.cancelled
subscription.completed
subscription.expired
```

Do not tick everything. Unmapped events are answered and ignored, so extra
events are noise, not danger — but the six above are the ones that must be there.

**This webhook is the only thing the app trusts as proof of payment.** A browser
redirect after checkout is not proof — a customer can close the tab while the
payment succeeds, or the reverse. The plan cutover happens on
`subscription.activated`, never on the frontend.

---

## Step 6 — Put it all into Render

Render → `velolead-web` → **Environment**:

```
RAZORPAY_KEY_ID                 rzp_test_...   (later rzp_live_...)
RAZORPAY_KEY_SECRET             the secret from step 4
RAZORPAY_WEBHOOK_SECRET         the string from step 5
RAZORPAY_PLAN_STARTER_MONTHLY   plan_...
RAZORPAY_PLAN_AGENCY5_MONTHLY   plan_...
RAZORPAY_PLAN_AGENCY10_MONTHLY  plan_...
```

Save — the service redeploys.

The env var names are not arbitrary: the app resolves a plan id by name from
`planIdEnvKey(slug, cycle)`, so `agency5_monthly` looks for
`RAZORPAY_PLAN_AGENCY5_MONTHLY`. A misspelling shows that tier as "contact
sales" instead of a checkout button — which is the safe failure, but still a
failure.

---

## Step 7 — Prove it works in test mode

1. Open `https://velolead.in/billing`
2. Pick **Agency 5** → checkout opens
3. Pay with a Razorpay **test card**: `4111 1111 1111 1111`, any future expiry,
   any CVV
4. Back in the app the plan should show **ACTIVE**

If it stays on "Payment processing", the webhook did not arrive. Check
Razorpay → Webhooks → your endpoint → **delivery logs**; they show the exact
response the app returned.

---

## Later, not now

**GST.** You are not registered, so you cannot issue a GST invoice. Some agencies
will ask, and a few will decline over it. That is fine and normal — GST is
mandatory only above ₹20 lakh turnover, and registering voluntarily means monthly
filings forever. Say so plainly when asked; do not invent a workaround.

**Switching to live.** When activation completes: regenerate keys in **Live
mode**, recreate the three plans in **Live mode** (test-mode plan ids do not
work live), point the webhook at live, and swap all six values in Render. Plans
and keys do not carry over between modes — this catches people out.

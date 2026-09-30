# Testing — one pass, in order

Everything here can be done today with no SIM. Work top to bottom; each part
assumes the one above it passed. Write the result in the box as you go — a test
you "think" passed is not a pass.

The order is not arbitrary. Part A proves the app; Part B proves the thing the
product actually sells. If A fails, B will fail for reasons that look like B's
fault and cost you hours.

---

## 0. Before anything — start the worker

```bash
npm run worker
```

Leave this terminal open for the whole session.

Without it, leads are **saved but never processed**: no AI reply, no scoring, no
alert. Every test below except A1 silently does nothing. Confirm it is alive:

```
https://velolead.in/api/health/worker   →   must return 200, not 503
```

> Last checked: worker had been down ~22 minutes. Assume it is down until that
> URL says otherwise.

---

# PART A — the app itself (~30 min, nothing external needed)

## A1. The agency walkthrough — do this first

Open an **incognito window**. Sign up as if you were an agency seeing this for
the first time. Do not use your existing login.

1. Sign up
2. Add a client business
3. Open that client → Settings → fill in everything the checklist asks for
4. Copy the client's website snippet

**Pass:** you got from signup to "this client is ready" without once thinking
"what is this?" or "what do I do here?"

This is the exact path you will walk an agency through. Every UI bug you found
this week came from doing this. Screenshot anything that makes you pause.

**Result:** ______

## A2. Website form → lead lands in the right place

Use the snippet from A1. Paste both lines into a blank `.html` file, open it in
a browser, fill the form.

**Pass, all three:**
- Lead appears in **that client's** dashboard
- Lead does **not** appear in your agency's own Leads
- The lead shows a `FAILED` event saying `no_contactable_channel`

That third one is not a bug — no WhatsApp is connected yet, and it proves the
system says so out loud instead of losing the lead.

**Result:** ______

## A3. Email actually reaches you

Settings → Channels → **Send test** → your own email address.

**Pass:** the mail arrives.

This matters more than it looks: when WhatsApp is unavailable, the hot-lead
alert falls back to email. If Resend is broken you would get no alert at all
and nothing on screen would say so.

**Result:** ______

## A4. Team invite

Team → invite your second email address.

**Pass:** invite email arrives, and the seat count goes up by one.

**Result:** ______

## A5. Delete the duplicate clients

Agency → the duplicate `VIONYX TECHNOLOGY` → Settings → bottom → **Delete client**.

**Pass:** both gone, and the slot counter drops (e.g. `2/5` → `0/5`).

**Result:** ______

## A6. The one-number guard (30 seconds)

On any client's Settings, put the **same number** in the owner field that is set
as that client's business number.

**Pass:** a red box appears — *"That is the same number their leads are messaged
FROM."*

**Result:** ______

---

# PART B — the WhatsApp loop, on Gupshup's free sandbox

No SIM needed. Gupshup lends you their number.

## B0. Fill in the client's business profile FIRST

This is not optional and it is easy to skip.

Client → Settings:
- **What this business does** — one or two real lines
- **Qualifying topics** — budget, timeline, city

The inbound screener compares each message against this profile. With the
profile empty, the prompt explicitly tells it to *"treat essentially everything
as a lead"* — so B4 below will fail, and it will look like the screener is
broken when it is only uninformed.

## B1. Get the sandbox

> **STATUS (1 Oct): stopped here.** Gupshup account created, but its mandatory
> MFA step needs an authenticator app that is not installed on the phone yet.
> Resume at: install Google Authenticator → scan the QR → enter the 6-digit code
> → **save the backup codes somewhere safe** → then create the app.
>
> Corrected links, because the old ones now redirect to marketing pages:
> dashboard is **apps.gupshup.io/whatsapp/dashboard** (not www.gupshup.io, not
> gupshup.ai). Sign-up is behind **Login → "Sign up here"**; Google sign-in skips
> the email verification step.
>
> Every new Gupshup app is a sandbox app until you press Go Live — there is no
> separate "sandbox" button to find. **Do not press Go Live**: it wants a real
> number and a payment method, and that is Sunday's job.


https://www.gupshup.io/developer/whatsapp-api → **Try sandbox for free**

Free, no payment method. Note down:
- app name
- API key
- the sandbox phone number

## B2. Connect it

Settings → Channels → **Paste them here**

| Field | Value |
|---|---|
| Gupshup app name | the sandbox app name |
| Source number | Gupshup's sandbox number |
| API key | the sandbox key |

Then paste the callback URL Velolead shows you into the sandbox app's webhook
field. **Skip the templates** — sandbox does not use them.

Owner WhatsApp number = **your own phone**. (The business number is Gupshup's,
so yours is free for this. This is why the sandbox setup is easier than using
your own SIM.)

## B3. The real test — a lead messages in

Have your mother send the sandbox opt-in keyword first (Gupshup's page tells you
what it is), then a normal enquiry:

> "kitchen ka rate kya hai?"

**Pass, in order:**
1. A lead appears in the dashboard within seconds
2. She gets an AI reply **in Hinglish**, asking a qualifying question
3. The lead gets a score (HOT / WARM / COLD)
4. If HOT — **your** phone gets the owner alert
5. You reply `won` to that alert → the lead closes in the dashboard

**Result:** ______

## B4. The screener — does it message everyone?

Same number, second message, something obviously not a customer:

> "Jio recharge offer, ₹239 me 28 din validity"

**Pass:** no sales reply is sent. The lead is still **visible in the dashboard**
(nothing is ever dropped) but marked screened out.

**Result:** ______

---

# PART C — what today CANNOT prove

Write these down so you do not finish Part B and conclude the product is done.

| Not tested today | Why | When |
|---|---|---|
| **First message to a form/ad lead** | When *we* message first, WhatsApp requires an approved template. Sandbox has none. | Sunday |
| Template approval by Meta | Needs a real WABA number | Sunday |
| Number quality rating / messaging limits | Real Meta enforcement only | After real traffic |
| Razorpay live payment end to end | Live mode, real money, and the webhook is not registered yet | Before customer #1 |
| Web service sleeping (free tier) | Render free sleeps after 15 min; a lead arriving then is lost | When you go paid |

**Part B tests the path where the lead messages first. Most real leads are the
other direction — form and ad leads, which we message first, which needs a
template.** That path has never run. It is Sunday's whole job.

---

# Scoreboard

| Test | Pass? | Notes |
|---|---|---|
| 0. Worker alive | | |
| A1. Agency walkthrough | | |
| A2. Form → right client | | |
| A3. Email arrives | | |
| A4. Team invite | | |
| A5. Delete duplicates | | |
| A6. One-number guard | | |
| B3. WhatsApp loop | | |
| B4. Screener blocks spam | | |

Anything that fails: screenshot it and send it over. Do not work around it —
a workaround you remember is a bug an agency will hit.

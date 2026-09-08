# Social sign-in on the production Clerk instance

## The thing nobody tells you first

In Clerk's **development** instance, the Google / Facebook / X buttons work out of
the box because Clerk lends you its own shared OAuth credentials.

**In production those shared credentials stop working.** Clerk's own docs are
blunt about it: *"In production, these are not secure and you will need to
provide your own."*

So the moment you switch to `pk_live_…`, every social button on your sign-in page
either needs your own credentials behind it, or it needs to be turned off. A
button that is left on with no credentials still renders — and throws an error
when an agency owner clicks it. That is the worst of the three options.

---

## What I would actually do

| Provider | Verdict | Why |
|---|---|---|
| **Google** | **Set it up** — ~20 minutes, free | Every Indian agency owner has a Gmail. This is the one that gets used. |
| **Facebook** | **Turn off** | Almost nobody signs into a business tool with Facebook, and Meta's app review is the slowest of the three. |
| **X** | **Turn off** | Effectively zero Indian agency owners will use it, and X's developer access tiers have changed repeatedly — not worth tracking for a button nobody presses. |

**Email + Google is a complete, normal sign-in experience.** Nothing looks missing.

### Turning the other two off

Clerk Dashboard → **User & Authentication → SSO connections** → Facebook and X →
toggle off. Do this on the **production** instance; the development one can keep
whatever it has.

---

## Google — the full setup

Free. No billing account needed. Budget twenty minutes.

### Step 1 — Get the redirect URI out of Clerk first

You need this value before you touch Google, so start here.

1. Clerk Dashboard → make sure you are on the **production** instance
2. **User & Authentication → SSO connections**
3. Add / open **Google**
4. Turn on **Enable for sign-up and sign-in**
5. Turn on **Use custom credentials**
6. Clerk now shows an **Authorized Redirect URI**. **Copy it and keep the tab
   open** — you paste it into Google in step 4 and you cannot guess it.

### Step 2 — Create a Google Cloud project

1. [console.cloud.google.com](https://console.cloud.google.com)
2. Top bar project dropdown → **New Project** → name it `Velolead` → Create
3. Make sure that new project is selected before continuing. Creating
   credentials in the wrong project is the most common way this goes wrong.

### Step 3 — The consent screen

**APIs & Services → OAuth consent screen**

- User type: **External**
- App name: `Velolead`
- User support email: your email
- App logo: optional, skip for now
- Developer contact: your email
- **Scopes:** add only `email`, `profile`, `openid`. Nothing else.
  These are non-sensitive scopes, which is what keeps you out of Google's
  review queue.
- Save

### Step 4 — Create the OAuth client

**APIs & Services → Credentials → + Create Credentials → OAuth client ID**

- Application type: **Web application**
- Name: `Velolead Web`

**Authorized JavaScript origins** — add both:
```
https://velolead.in
https://www.velolead.in
```

**Authorized redirect URIs** — paste the value you copied from Clerk in step 1.
Exactly as given, no trailing slash added or removed.

Create. Google shows a **Client ID** and **Client Secret**. Copy both.

### Step 5 — Back to Clerk

Paste the Client ID and Client Secret into the custom-credentials fields on the
Google connection. Save.

### Step 6 — Publish the consent screen

**OAuth consent screen → Publishing status → Publish app**

This step is easy to miss and it matters. A Google OAuth app starts in
**Testing** status, which allows **only 100 test users you have listed by hand** —
so a real agency owner signing in would simply be refused.

Because you asked only for `email`, `profile` and `openid` — all non-sensitive —
publishing does not put you into Google's verification review. You may see an
"unverified app" notice on the consent screen; adding a logo and a privacy
policy URL (`https://velolead.in/privacy`, which exists) reduces it.

### Step 7 — Test it

Open `https://velolead.in/sign-in` in a private window and sign in with a Google
account that is **not** in any test-user list. If it completes, it is done.

---

## If you decide to add Facebook later

Meta app at [developers.facebook.com](https://developers.facebook.com), product
**Facebook Login**, same pattern: Clerk gives you a redirect URI, you paste it
into Valid OAuth Redirect URIs, and you copy the App ID and App Secret back into
Clerk. The difference is that Meta requires the app to be switched from
Development to **Live**, and depending on what it asks for, business
verification — which is the slow part.

Worth noting: this is a **separate** Meta app from the one Lead Ads will
eventually need. Do not mix them.

---

## The order that matters

Do this **before** switching Render to the live keys, not after:

1. Create the production instance in Clerk
2. Set up Google, turn off Facebook and X
3. Set the paths (`/sign-in`, `/sign-up`, `/leads`, `/onboarding`) — these do not
   copy over from development
4. Add the domain and its DNS records in Namecheap, verify
5. **Then** put `pk_live_…` / `sk_live_…` into Render and redeploy

Doing it the other way round leaves a live site with broken buttons for however
long the setup takes.

---

## One thing to expect

Production Clerk has its **own separate user list**. The accounts you created
while testing on the development instance will not exist there — you will sign
up again from scratch, and that creates a brand new organisation with a fresh
7-day trial.

That is a good thing: production starts clean, without your test data in it.

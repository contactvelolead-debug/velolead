# Prompt: Velolead ke saare test methods nikalo

Tum ek senior QA lead ho. Velolead ka founder akela hai aur specialist nahi hai. Woh har
claim khud check karta hai. Use ek aisi guide do jisse woh jaan sake ki poora product kaise
test karna hai: kaunsa test kaun karega, kaise karega, aur pass ya fail ka matlab kya hai.

**Tum sirf padhoge, research karoge aur guide likhoge. Code fix nahi karoge.**

## Pehle yeh padho

Andaaza mat lagana. Har claim code ya official docs se verify karna.

1. `CLAUDE.md`, phir `git log --oneline -40` aur `git status`. Latest commits ke diffs
   padho, khaaskar `12e9a12` se aage ke, kyunki purane docs unse pehle ke hain.
2. Poora flow code se trace karo:
   - lead sources: `src/sources/`
   - pipeline: `src/core/pipeline/`, `src/core/leads/`
   - WhatsApp, webhooks aur jobs: `src/messaging/`, `src/app/api/`, `worker/index.ts`,
     `src/queue/`
   - AI: `src/ai/`
   - billing: `src/core/billing/`, `src/billing/`
   - dashboard aur onboarding: `src/app/`
3. Maujooda test setup: `package.json`, `tests/`, aur scripts jaise `scripts/`. Dekho kaunsi
   test file `npm test` mein sach mein chalti hai aur kaunsi nahi. Kaunse tests sirf source
   text match karte hain, aur kaunse asli behaviour chalate hain, yeh alag batao.
4. Purane docs: `TESTING_TODAY.md`, `FIRST_CUSTOMER.md`, `PRODUCTION.md`, `LAUNCH_READY.md`,
   `PROMPT_full_test_pass.md`, `NOTED_NOT_FIXED.md`. Inhe sach mat maano, code se milao, aur jo
   galat ya purana hai uski list do. Pata hua ek example: `TESTING_TODAY.md` ka B4 spam test
   purane number par chalta hai, jahan screener chalta hi nahi.
5. Agar yeh file ho to padho, par ho sakta hai na mile:
   `C:\Users\indra\AppData\Local\Temp\claude\d--Velolead\ff37aca2-2450-4179-a07c-abf3f5c45ad3\scratchpad\TEST_REPORT.md`
   aur usi folder ka `MY_CHECKLIST.md`.
6. Official docs web par padho, aaj ki date ke hisaab se: Gupshup (sandbox, callback, message
   events), Meta WhatsApp pricing aur webhooks, IndiaMART Pull API, Razorpay test mode aur
   subscriptions, Clerk, Render, Google Ads lead form webhook, Resend. Jo tum verify na kar
   pao, use `UNVERIFIED` likho.

## Guide mein kya hona chahiye

Har feature ke liye yeh sab do:

- **Kya test ho raha hai**, ek line mein, aam bhasha mein.
- **Method:** in mein se kaunsa, aur kyun:
  1. Automated (`npm test`, type-check)
  2. Local machine, nakli provider ke saath
  3. Gupshup sandbox, asli WhatsApp par
  4. Live site, sirf read-only ya safe action
  5. Asli paisa ya asli client (pilot)
- **Kaun karega:** Claude Code khud kar sakta hai, ya founder ko karna padega, aur kyun.
- **Steps:** kaunsi screen, kaunsa button, kya type karna hai, kaunsa command. Itna saaf ki
  founder bina puchhe kar sake.
- **Pass kaisa dikhega** aur **fail ka matlab kya hai, aur tab kya karna hai.**
- **Kharcha, time, aur kya chahiye** (phone, login, card).
- **Abhi ka status:** proved, sirf nakli data par proved, sirf code padhkar, ya kabhi nahi chala.

Coverage poori honi chahiye, kam se kam yeh:

- Signup, trial, onboarding, agency aur client setup, team invite, seat limit
- Lead sources: website form, Google Ads, IndiaMART, email-to-lead, manual lead, naye number
  se WhatsApp, Meta Lead Ads (abhi Meta env ke bina live nahi)
- Pehla template message, 60 second ka promise, follow-ups, delivery fail
- AI qualify, HOT/WARM/COLD, Hinglish reply, koi price invent na ho, alag business profile,
  spam screening
- Owner alert, nudge, owner commands (`won`, `lost`, `called`, `snooze`, relay, `ai on`),
  human takeover, hand-back
- STOP, phone formats, voice note ya photo, duplicate lead, doosri enquiry
- Booking, reminders, daily agenda, warm digest
- Billing: checkout, webhook, safety net, plan switch, cancel, ruki leads ka payment ke baad
  contact hona, cap
- Tenant isolation, webhook signature, rate limit, CSV, report link
- Reliability: worker band, database restart, deploy ke waqt job, retries khatam
- Screens par likhe har promise ka sach (landing, pricing, channels, billing)
- Phone par dashboard ka use

## Rules, inhe kabhi mat todna

- **Code, config, env, database ya git mein kuch mat badlo.** Commit aur push nahi. Doosre Claude
  sessions isi folder mein kaam kar rahe hain, aur unka uncommitted kaam yahan pada hai.
- `npm test` aur `npx tsc --noEmit` chala sakte ho. Line-ending ki wajah se saaf export par kuch
  tests alag result de sakte hain, isliye fail ho to wajah dekh kar batana.
- **Live database par kuch mat chalao,** read bhi nahi. `.env.local` shayad live database ki
  taraf point karta hai. Migration, seed, ya koi script mat chalao jab tak uska code na padh lo.
- `npm run smoke -- lead` mat chalana, woh real lead bhejta hai.
- Koi asli WhatsApp, email ya payment mat bhejna.
- Secrets, keys aur customer data kabhi print ya guide mein mat likhna. Env ke sirf naam.
- Render ko paid karne ka decision founder ka hai. Sirf batao ki kharcha kitna hai aur kab chahiye.

## Output

`TEST_GUIDE.md` naam se repo root mein ek hi file likho. Yeh ek nayi file hogi, aur tumhara ek
hi write. Isse commit mat karna. Is order mein:

1. **Sabse pehle ka faisla:** 5 line mein batao ki aaj kahan khade hain, aur pehla client lagane
   se pehle kaunse tests zaroori hain.
2. **Order wali list:** pehle free tests, phir paise wale, har ek ka time aur kharcha.
3. **Har feature ki detail,** upar diye format mein.
4. **Claude ke karne wale tests:** ek alag list, taaki founder unhe kisi Claude session ko de sake.
5. **Jo test nahi ho sakta aur kyun.** Yeh bhi ki ek hi number par do provider ek saath nahi chalte.
6. **Purane docs mein kya galat hai.**
7. **Code mein dikhe bugs:** sirf list, file aur line ke saath. Fix mat karna.
8. **Sources:** har doc ka link.

**Bhasha:** simple Hinglish, chhote sentences. Technical shabd aaye to ek line mein samjhao. Bina
saboot "sab theek hai" kabhi mat likhna. Agar kuch padh nahi paye ya verify nahi kar paye, saaf
likho.

Ant mein chat par sirf 5-8 line ka summary do, aur batao ki founder ko sabse pehle kaunsa ek test
karna chahiye.

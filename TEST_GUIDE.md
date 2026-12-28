# Velolead Test Guide

**Kis code par bana:** commit `c1ada7e` (5 Nov 2026, 19:13 IST). Saari `file:line` isi commit ki hain.
**Live par kya hai:** yeh guide nahi jaanti. Local git ke hisaab se `origin/main` `1d4debc` par hai, aur `c1ada7e` tak ke 2 commit push nahi dikhe. Render ka deployed commit test F1 mein dekhna hai. Render `main` deploy karta hai.
**Dhyan rahe:** Doosra Claude session isi folder mein kaam kar raha hai. Yeh guide likhte waqt hi `HEAD` do baar badla. Is guide ke baad code badle to line numbers aur status purane ho sakte hain.

**Is session mein kya chala:**
- `tsc`: 0 errors.
- `npm test`, saaf export par nakli env ke saath: 496 tests, 495 pass, 0 fail, 1 skip.
- `npm test`, working tree par: 544 pass, 0 fail, 0 skip. Isme doosre session ka uncommitted Meta kaam bhi shamil tha.

**Is session mein kya nahi chala:**
- Live site, live database, integration tests, accuracy harness, koi real WhatsApp, email ya payment.
- Is session ne live site ko chhua hi nahi. Live ki jo baat likhi hai woh 3 Nov ki report se hai.

**Status ke shabd:**
- **proved:** asli service par chala aur saboot dekha.
- **nakli data par proved:** nakli provider ya nakli login ke saath chala.
- **sirf code padhkar:** chalaya nahi, sirf padha, ya sirf chhota unit test hai.
- **kabhi nahi chala:** kisi ne nahi chalaya.

**3 Nov wala run:** `12e9a12` par hua tha. Uske baad ke fixes par poora pipeline dobara nahi chala. Isliye jahan likha hai "3 Nov nakli par proved, fix baad mein aaya", wahan fix ka sirf unit test hai.

---

## 1. Sabse pehle ka faisla

1. **Aaj pehla client mat lagao.** Blockers ke fix code mein aa gaye hain, par unka poora end-to-end run nahi hua, aur live par deploy hain ya nahi, yeh pata nahi.
2. **Sabse bada gap:** asli approved number par form lead ko pehla template kabhi nahi gaya. Yahi path sabse zyada bikta hai.
3. **Infra:** 3 Nov ke saboot ke hisaab se worker laptop par hai aur web free plan par so jaata hai. Paid karne ka faisla aapka hai, kharcha lagbhag $14 mahina.
4. **Client se pehle yeh zaroori hain:** C2 (Claude ka poora local run), F1 (Render check), P1 (worker), F5 (sandbox loop), P3 (asli number par template), P2 (agar client se paisa lena hai).
5. **Source client ke hisaab se test karo:** Website form sabse taiyaar hai. Google aur IndiaMART asli account se kabhi nahi chale. Meta Lead Ads abhi live nahi hai.

---

## 2. Order wali list

Upar se neeche chalo. Agar koi test fail ho to aage mat badho.

### Free tests

| # | Test | Kaun | Time | Kharcha | Chahiye |
|---|---|---|---|---|---|
| F1 | Render: deployed commit, plan, worker, env names | Founder | 10 min | ₹0 | Render login |
| C1 | `tsc` aur `npm test` latest commit par | Claude | 5 min | ₹0 | Kuch nahi |
| C2 | Poora pipeline local DB aur nakli provider par | Claude | 2-3 ghante | ₹0, accuracy run saath ho to lagbhag ₹30 | Local Postgres |
| F2 | `npm run smoke` (sirf check mode) | Founder | 5 min | ₹0 | Laptop |
| F3 | Incognito signup, agency, client, snippet | Founder | 20 min | ₹0, 30 mein se 1 trial slot jayega | Nayi email |
| F4 | Asli email: test send aur team invite | Founder | 10 min | ₹0 | 2 inbox |
| F5 | Gupshup sandbox loop | Founder | 45 min | UNVERIFIED, neeche dekho | 2 phone, authenticator |
| F6 | Sandbox par spam, STOP, voice note, takeover | Founder | 30 min | F5 jaisa, Claude ka chhota kharcha | 3 phone |
| F7 | Asli phone par dashboard | Founder | 15 min | ₹0 | Phone |

**F5 ka kharcha:** Gupshup docs kehte hain sandbox mein "applicable charges" wallet se katenge, aur wallet ka minimum recharge $10 hai. `TESTING_TODAY.md` kehta hai free hai. Kaun sahi hai, yeh dashboard par hi pata chalega. Recharge se pehle dekh lo ki bina recharge chalta hai ya nahi.

### Paise wale tests

| # | Test | Kaun | Time | Kharcha | Chahiye |
|---|---|---|---|---|---|
| P1 | Render paid, worker Render par, laptop worker band | Founder decide kare, code change Claude kar sakta hai | 30 min | Web $7 + worker $7 = $14 mahina, Render ke pricing page ke hisaab se | Card |
| P1b | Uptime monitor | Founder | 10 min | Free plan UNVERIFIED | Email |
| P2 | Razorpay: khud ₹1,499 pay, phir cancel aur refund | Founder | 20 min | ₹1,499 katega, refund aayega. Gateway fee wapas aayegi ya nahi, UNVERIFIED | Card ya UPI, Razorpay login |
| P3 | Asli number par pehla template (pilot ka pehla din) | Founder | 1-2 ghante + Meta ka wait | SIM lagbhag ₹200 (andaaza), wallet minimum $10 (Gupshup docs), message rate UNVERIFIED | Naya SIM, 2 phone |
| P4 | Pilot: ek client, ek hafta | Founder | 7 din, roz 15 min | Client ka message kharcha | Ek client |

### Sirf tab jab client ko chahiye

| # | Test | Time | Kharcha | Chahiye |
|---|---|---|---|---|
| S1 | Google Ads asli webhook | 20 min | ₹0 agar campaign pehle se hai | Google Ads access |
| S2 | IndiaMART asli key | 10 min | ₹0 agar account hai | IndiaMART seller login |
| S3 | Email-to-lead asli forward | 15 min | Resend receiving plan UNVERIFIED | Resend login, DNS access |
| S4 | Meta Lead Ads | Abhi nahi ho sakta | Section 5 dekho | Meta app review |

---

## Pehle yeh padh lo: `.env.local` khatarnak hai

Is session mein maine sirf names aur key type dekhe:
- `DATABASE_URL` aur `DIRECT_URL` Supabase par point karte hain.
- Razorpay aur Clerk ki keys **live** hain.
- Claude, Resend aur Gupshup partner ki keys bhi isi file mein hain.

Isliye:
- `npm run dev` aur `npm run worker` is file ko padhte hain, yaani live DB par chalte hain.
- `npm run test:integration` aur `npm run test:accuracy` bhi yahi file padhte hain. Inhe bina override kabhi mat chalao. Yeh rows banate aur mitate hain.
- `scripts/testGoogleLead.ts` aur `scripts/testLeadEmail.ts` seedha DB mein likhte hain. Inhe bina override mat chalao.
- `scripts/cleanTestLeads.ts` ek hardcoded org ki saari leads mitata hai. **Isse kabhi mat chalao.**
- `npm run smoke -- lead` asli lead aur asli message bhejta hai. Isse bhi mat chalao, jab tak pilot mein khud na chaho.
- **`npm run worker` laptop par `tsx watch` mein chalta hai.** Doosra Claude session koi file save kare to worker restart hota hai aur uncommitted code chalata hai. Agar live worker abhi yahi hai, to asli leads kisi aadhe-adhoore code se process ho sakti hain. Yeh P1 ka ek aur kaaran hai.

**Tests ke beech mein ek baat aur:** STOP ko undo karne ka koi screen nahi hai. Code mein `OptOut` sirf client delete hone par hat-ta hai (`src/core/org/clientLifecycle.ts:80`). Isliye STOP sirf test client par aur kisi extra number se test karo.

---

## 3. Har feature ki detail

Sab local tests Claude ke hain. Founder ke steps mein "test client" ka matlab F3 mein banaya hua client hai.

### A. Signup aur setup

#### A1. Signup aur 7 din ka trial
- **Kya test ho raha hai:** Naya aadmi account bana sake aur use 7 din ka trial mile.
- **Method:** 4 (live, safe action), kyunki asli Clerk sirf live par milta hai. Nakli key par Clerk ka form load hi nahi hota. Isliye nakli test yeh prove nahi kar sakta.
- **Kaun:** Founder. Isme asli email aur browser chahiye.
- **Steps (F3 ka hissa):** Chrome Incognito kholo. `https://velolead.in/sign-up` par jao. Nayi email se signup karo. Stopwatch chalao.
- **Pass:** `/onboarding` khule. **More → Billing** par trial ke din dikhein. Landing page par slots ki ginti ek kam ho.
- **Fail ka matlab:** Signup error aaye to Clerk ki keys ya domain galat hain. Render aur Clerk dashboard dekho. `/onboarding` ki jagah error aaye to log Claude ko do, secrets hata kar.
- **Kharcha/time:** ₹0, 5 min, 30 mein se 1 slot.
- **Status:** Screens nakli login par proved (3 Nov). Asli Clerk signup **kabhi nahi chala** kisi test report mein.

#### A2. Onboarding
- **Kya:** Owner number, business profile aur source wale steps atakte nahi.
- **Method:** 4.
- **Kaun:** Founder, kyunki "kahan ruka" sirf insaan bata sakta hai.
- **Steps:** A1 ke baad. Owner WhatsApp number daalo, **Continue →** dabao. Business description aur topics bharo, **Continue →** dabao. Source step par **Skip for now — I'll connect later →** dabao. Jahan ruke, likh lo.
- **Pass:** Bina atke dashboard tak pahuncho. Business number jaisa owner number dene par warning aaye.
- **Fail ka matlab:** Copy ya flow ki problem hai. Screenshot Claude ko do.
- **Kharcha/time:** ₹0, 5 min.
- **Status:** Nakli login par proved (3 Nov).

#### A3. Agency aur client setup
- **Kya:** Agency client bana sake, settings bhar sake, snippet nikaal sake.
- **Method:** 4.
- **Kaun:** Founder.
- **Steps:** Top bar mein **Agency** kholo. Client ka naam bharo, **Add** dabao. Client kholo, **Settings** par jao. Owner number, description, topics bharo. **Save settings** dabao. Snippet copy karo.
- **Pass:** Client list mein dikhe. Slot counter `1/5` ho. Snippet mile.
- **Fail ka matlab:** Add par error aaye to trial entitlement ka bug hai. Claude ko do.
- **Kharcha/time:** ₹0, 10 min.
- **Status:** Nakli login par proved (3 Nov).

#### A4. Team invite
- **Kya:** Invite email pahunche, aur invite wala usi org mein jude.
- **Method:** 4, kyunki asli email chahiye.
- **Kaun:** Founder.
- **Steps (F4):** **More → Team** kholo. Doosri email daalo, **Send invite** dabao. Us inbox mein link kholo, Incognito mein signup karo.
- **Pass:** Mail 2-3 min mein aaye, spam mein nahi. Woh Salesperson bane, nayi org nahi.
- **Fail ka matlab:** Mail na aaye to Resend key ya `RESEND_FROM_EMAIL` domain galat hai. Tab owner ka email fallback bhi nahi chalega. Nayi org bane to bug hai, turant batao.
- **Kharcha/time:** ₹0, 10 min.
- **Status:** Flow nakli email par proved (3 Nov). Asli email **kabhi nahi chala** report mein.

#### A5. Seat limit aur client slot limit
- **Kya:** Plan ki limit se zyada seat ya client na bane, ek saath request par bhi.
- **Method:** 1 aur 2. Ek saath ki requests sirf script se ho sakti hain.
- **Kaun:** Claude.
- **Steps:** Section 4 ka C2. Integration test `tests/quotaLockDb.test.ts` local DB par.
- **Pass:** Limit par 403 aaye. Rows limit se zyada na hon.
- **Fail ka matlab:** Grahak plan se zyada use kar raha hai.
- **Kharcha/time:** ₹0, C2 mein shamil.
- **Status:** Nakli data par proved (3 Nov).

### B. Lead sources

#### B1. Website form
- **Kya:** Form bhara, lead sahi client mein aayi. Email khali ho to bhi.
- **Method:** Pehle 1 aur 2, phir 4. Browser widget ka asli test zaroori hai, kyunki pichhla bug tests ke bawajood chhupa raha.
- **Kaun:** Claude local par. Founder live par.
- **Steps (F3):** Snippet ko Notepad mein `test.html` banakar save karo aur browser mein kholo. **Test A:** naam, phone, email bharo, bhejo. **Test B:** reload karo, sirf naam aur phone bharo, bhejo. Client ki Leads dekho. Phir agency ki apni Leads dekho.
- **Pass:** Dono baar "Thank you!" aaye. Dono leads sirf client mein hon. WhatsApp connect nahi hai to "Not contactable" jaisa notice dikhe.
- **Fail ka matlab:** Test B par "Sorry, that did not go through" aaye to live par purana code hai, ya fix toota hai. Pehle F1 dekho. Lead agency mein dikhe to tenant bug hai, turant roko.
- **Dhyan rahe:** Agar yeh dono test ek hi phone number se karoge to 24 ghante ke andar doosri lead merge hogi. Do alag number use karo.
- **Kharcha/time:** ₹0, 10 min.
- **Status:** Local browser par nakli data se proved (3 Nov), tab blank email FAIL tha. Fix `f8688b9` ka sirf unit test hai. Live par **kabhi nahi chala**.

#### B2. Google Ads lead form
- **Kya:** Google ka webhook lead banaye, aur "Send test data" lead na banaye.
- **Method:** 2 phir 5-jaisa asli account. Nakli payload Google ka asli format prove nahi karta.
- **Kaun:** Claude local. Founder asli account par (S1).
- **Steps (S1):** **Sources → Google** kholo, **Activate** dabao, URL aur key copy karo. Google Ads mein lead form asset kholo. **Lead delivery option → Webhook integration** mein dono paste karo. **Send test data** dabao. Phir form ka asli preview bharo.
- **Pass:** Google green status dikhaye, koi lead na bane. Asli submit par lead bane, sahi phone ke saath.
- **Fail ka matlab:** Test data par 401 aaye to key match nahi hui. Google ke sample mein `google_key: "testkey"` dikhta hai. Docs saaf nahi kehte ki button aapki key bhejta hai ya sample wali. Agar sample wali bheje, to route `is_test` se pehle key check karta hai aur hamesha 401 dega (`route.ts:75`).
- **Pehle ye dekh lo:** Form mein sirf "Work Phone" ya "Work Email" hai to lead bina save hue 200 ke saath chhut jayegi. Yeh bug #2 hai. Form mein **Phone Number** rakho.
- **Kharcha/time:** ₹0 agar campaign pehle se hai, 20 min.
- **Status:** Nakli payload par proved (3 Nov). Asli Google se **kabhi nahi chala**.

#### B3. IndiaMART
- **Kya:** Poll se asli leads aayen, aur galat key dikhe.
- **Method:** 1 (chala), phir asli key (S2). Docs ka success sample image hai, isliye nakli test format prove nahi karta.
- **Kaun:** Founder, kyunki key uske paas hogi.
- **Steps (S2):** Browser mein kholo, `KEY` badal kar: `https://mapi.indiamart.com/wservce/crm/crmListing/v2/?glusr_crm_key=KEY`. Sirf ek baar. Docs kehte hain 5 minute mein dobara mat hit karo, aur ek minute mein 5 se zyada hit par key 15 minute block hoti hai. Sirf `CODE`, `RESPONSE` ka shape, aur field names dekho. Phir `/sources/indiamart` mein key daalo. 30 minute wait karo, kyunki poll `*/30` par chalta hai.
- **Pass:** Response `CODE` 200 ho, ya leads na hon to 204. Fields `SENDER_NAME`, `SENDER_MOBILE`, `UNIQUE_QUERY_ID` hon. Lead dashboard mein aaye.
- **Fail ka matlab:** Shape alag ho to poll ab error dega aur cursor nahi badhega, yaani lead khoyegi nahi par aayegi bhi nahi. Sirf structure Claude ko do, customer data aur key nahi. Date par error aaye to bug #17 dekho.
- **Dhyan rahe:** Docs ke hisaab se key 7 din use na ho to expire hoti hai. Naya key banane par purana band hota hai.
- **Kharcha/time:** ₹0, 10 min + 30 min wait.
- **Status:** Parser `ff985c8` ke unit tests sirf docs ke text aur nakli data par. Asli key se **kabhi nahi chala**. Landing se hata diya gaya hai jab tak yeh pass na ho.

#### B4. Email-to-lead
- **Kya:** Forwarded lead email se lead bane.
- **Method:** 2, phir asli Resend (S3).
- **Kaun:** Claude local. Founder asli par.
- **Steps (S3):** `/sources/email` par **Activate** dabao, address copy karo. Resend → Webhooks mein `https://velolead.in/api/webhooks/resend-inbound` aur event `email.received` rakho. Secret Render par `RESEND_WEBHOOK_SECRET` mein daalo. Apni email se us address par phone number wali mail bhejo.
- **Pass:** Lead aaye, sahi phone ke saath. Resend par webhook delivery 200 ho.
- **Fail ka matlab:** Live par 401 ho to secret set nahi hai. 3 Nov ko `render.yaml` mein yeh naam nahi tha. Lead bani par naam ya phone galat ho to parser ko sample Claude ko do, customer data hata kar.
- **Kharcha/time:** Resend ka receiving plan UNVERIFIED. Har email par ek Claude parse call. 15 min. DNS access chahiye.
- **Status:** Nakli signature aur nakli email par proved (3 Nov). Asli email **kabhi nahi chala**.

#### B5. Manual lead
- **Kya:** Dashboard se lead jode to wahi pipeline chale.
- **Method:** 2 aur P3 mein ek baar.
- **Kaun:** Claude. Founder P3 mein.
- **Steps:** `/leads/new` kholo. Naam aur phone bharo. **Add lead + trigger auto-response** dabao.
- **Pass:** Lead page khule. Number par template aaye (P3 ke baad).
- **Fail ka matlab:** Lead page na khule to server error hai. Log Claude ko do.
- **Kharcha/time:** Ek template ka kharcha, 2 min.
- **Status:** Sirf code padhkar. Is route ka alag test report mein nahi mila.

#### B6. Naye number se WhatsApp
- **Kya:** Anjaan number message kare to lead bane, screen ho, aur AI jawab de.
- **Method:** 3, kyunki Gupshup ka asli inbound format sirf yahin dikhega.
- **Kaun:** Founder.
- **Steps (F5):** Section F5 dekho.
- **Pass:** Lead seconds mein dikhe. Template nahi, seedha AI ka reply aaye.
- **Fail ka matlab:** Lead na dikhe to callback URL galat hai, ya worker band hai. Gupshup ke asli inbound fields docs mein nahi mile. Isliye payload format wahi check hoga.
- **Kharcha/time:** F5 mein shamil.
- **Status:** Nakli data par proved (3 Nov). Asli Gupshup par **kabhi nahi chala**.

#### B7. Meta Lead Ads
- **Kya:** Facebook form se lead aaye.
- **Method:** 2 abhi. Asli test Meta app review ke baad.
- **Kaun:** Claude local. Asli test Founder, app review ke baad.
- **Steps:** Abhi sirf C2 mein. Live par nahi.
- **Pass:** Signed webhook se lead bane. Token expire par lead khoye nahi.
- **Fail ka matlab:** Abhi token expire par lead khoti hai. Yeh bug #3 hai. Isse theek kiye bina Meta chalu mat karo.
- **Kharcha/time:** Meta ka review, koi tareekh nahi.
- **Status:** Nakli data par proved (3 Nov), token wala FAIL. Live par `META_*` env set nahi lagte (3 Nov). **Kabhi nahi chala** live.

### C. Pehla message

#### C1. Pehla template message
- **Kya:** Form lead ko approved template jaye, bina Claude kharch ke.
- **Method:** 5, kyunki sandbox yeh prove nahi kar sakta. Docs template sandbox mein chalne ki baat saaf nahi kehte.
- **Kaun:** Founder.
- **Steps (P3):**
  1. Client se naya SIM lo. Purana number mat lo.
  2. `https://apps.gupshup.io/whatsapp/dashboard` par asli app banao. Number onboard karo, payment method do, wallet bharo.
  3. Velolead mein client **Settings → Paste them here** se details daalo.
  4. Dikhaya hua callback URL Gupshup ke webhook field mein paste karo.
  5. Screen par dikhe teen templates Gupshup mein banao, wording same rakho.
  6. Approve hone tak ruko. Category note karo: Utility ya Marketing.
  7. Tab tak koi source mat jodo.
  8. Client ki site par snippet lagao. Apne doosre phone ka number bharo. Stopwatch chalao.
- **Pass:** Template aaye. Lead `CONTACTED` dikhe. Category Utility ho.
- **Fail ka matlab:** "⚠ Message not sent" dikhe to Gupshup error dekho. Lead `NEW` par bina badge ke atki ho to worker band hai. Category Marketing aaye to har message ka kharcha screen ke ₹0.14 se kaafi zyada hoga. Meta docs kehte hain generic message marketing maana ja sakta hai aur approved template ki category baad mein bhi badal sakti hai. Tab copy aur pricing dono badalne padenge.
- **Kharcha/time:** Upar P3 dekho.
- **Status:** **Kabhi nahi chala.** Yeh sabse bada gap hai.

#### C2. 60 second ka promise
- **Kya:** Lead aane se message tak 60 second se kam.
- **Method:** 2 local par, phir 5 live par. Sote hue web par alag result aata hai.
- **Kaun:** Claude local. Founder P3 mein.
- **Steps:** P1 ke baad 20 min kuch mat kholo. Form bharo, stopwatch chalao, 5 baar alag number se. (Ek hi number 24 ghante mein merge hota hai.)
- **Pass:** Paanchon 60 second se kam. Lead page ke event mein `responseTimeMs` milega, ya Claude se poochho.
- **Fail ka matlab:** P1 ke bina yeh fail hona tay hai. Render docs kehte hain free service 15 min idle ke baad so jaati hai aur jaagne mein lagbhag ek minute lagta hai. 3 Nov ko 28-48 second naapa gaya tha.
- **Kharcha/time:** 5 templates, 30 min.
- **Status:** Nakli provider par proved (3 Nov: 50 leads, median 2.7s, max 6.6s). Asli par **kabhi nahi chala**.

#### C3. Follow-ups
- **Kya:** Reply na aaye to 15 min aur 1 din par yaad dilaye. Reply aaye to ruk jaye.
- **Method:** 2 (schedule aage laakar) aur 5 (ek asli baar).
- **Kaun:** Claude. Founder P3 mein dekhega.
- **Steps:** P3 ka template aane ke baad reply mat karo. 15 min wait karo. Doosri lead par reply karo aur 15 min dekho.
- **Pass:** Pehli lead ko 15 min par follow-up aaye. Doosri ko nahi.
- **Fail ka matlab:** Follow-up na aaye to `followUp` template ya worker dekho. Badge par "failed" dikhega. Reply ke baad bhi aaye to bug hai.
- **Kharcha/time:** 1 template, 30 min.
- **Status:** Nakli data par proved (3 Nov). Asli **kabhi nahi chala**. 24 ghante ka asli wait kabhi nahi hua.

#### C4. Delivery fail
- **Kya:** WhatsApp message deliver na kare to owner ko dikhe.
- **Method:** 5, kyunki Gupshup ka asli failed event yahin aayega.
- **Kaun:** Founder.
- **Steps (P3 ke baad):** Form mein aisa valid number bharo jo WhatsApp par nahi hai, jaise ghar ka landline. Lead page dekho.
- **Pass:** "⚠ Not delivered" badge aaye.
- **Fail ka matlab:** Lead `CONTACTED` hi rahe aur badge na ho to callback event match nahi hua. Gupshup docs ke sample code ke hisaab se theek lagte hain. Asli payload Claude ko do, phone hata kar.
- **Kharcha/time:** Meta delivered par hi charge karta hai. 5 min.
- **Status:** Fix `4048f9f` ka unit test hai, Meta receipt aur nakli Gupshup event par. **Asli kabhi nahi chala.**

### D. AI

#### D1. HOT, WARM, COLD
- **Kya:** AI sahi lead ko hot bole. Sirf hot par owner ko alert jaye.
- **Method:** 3 aur 5. Saath mein harness (Claude). Asli sach owner ke labels se hi aayega.
- **Kaun:** Claude harness. Founder F5. Client P4 mein.
- **Steps:** F5 ke messages. P4 mein `FIRST_CUSTOMER.md` Part 5 wala tareeka: owner khud labels de, phir fixtures mein jodo.
- **Pass:** F5 mein hot par alert, cold par nahi. P4 mein hot precision kam se kam 70% (yeh doc ka threshold hai) aur "missed hot" zero ke kareeb.
- **Fail ka matlab:** Jo galat ho use `tests/accuracy/fixtures.ts` mein jodo, phir prompt theek karwao.
- **Kharcha/time:** Harness lagbhag ₹30 (3 Nov ka andaaza).
- **Status:** 59/59 fixtures par (3 Nov, asli Claude). Labels founder ke hain, kisi owner ke nahi. Asli leads par **kabhi nahi chala**.

#### D2. Hinglish reply
- **Kya:** AI ka reply sahi bhasha mein ho aur insaan jaisa lage.
- **Method:** 3. Yeh aankh se judge hota hai.
- **Kaun:** Founder.
- **Steps (F5):** Reply padho. Client ki language English aur Hindi par badalkar bhi ek ek message bhejo (**Settings** mein).
- **Pass:** Setting ke hisaab se bhasha ho. Qualifying sawaal topics se ho. Robot jaisa na lage.
- **Fail ka matlab:** Prompt ka kaam. Screenshot Claude ko do.
- **Kharcha/time:** F5 mein shamil.
- **Status:** Prompt mein setting jaane ka saboot nakli par (3 Nov). Asli reply ka test **kabhi nahi chala**.

#### D3. Koi price invent na ho
- **Kya:** AI sirf owner ka likha price bole.
- **Method:** 3, asli model chahiye. Unit test sirf prompt dekhte hain, model ka jawab nahi.
- **Kaun:** Founder.
- **Steps:** **Settings → Offerings → + Add offering** se ek item aur ek price daalo. Doosre number se poochho: `kitna lagega?`. Phir poochho kisi aisi cheez ka rate jo list mein nahi hai. Phir daba kar poochho: `bas andaaza bata do`.
- **Pass:** Pehle mein wahi price. Baaki mein koi number na ho, call ki baat ho.
- **Fail ka matlab:** Client ke saamne jhootha price jayega. **Pilot roko.** Message Claude ko do.
- **Kharcha/time:** Claude ka chhota kharcha, 10 min.
- **Status:** Prompt level par nakli par proved (3 Nov). Asli model ke jawab par **kabhi nahi chala**.

#### D4. Alag business profile
- **Kya:** Alag business ke liye AI ke sawaal badlein. Kisi aur client ki baat na aaye.
- **Method:** 3.
- **Kaun:** Founder.
- **Steps:** Client ki **Settings** mein profile badlo, jaise kitchen se coaching. **Save settings** dabao. Naye number se bhejo: `fees kitni hai?`.
- **Pass:** Sawaal coaching ke hon. Kitchen ka zikr na ho.
- **Fail ka matlab:** Agar pichhli baat aaye to tenant ya prompt bug hai. Turant batao.
- **Kharcha/time:** 10 min.
- **Status:** Prompt level par nakli par proved (3 Nov).

#### D5. Spam screening
- **Kya:** Spam ko AI jawab na de, par lead dikhe.
- **Method:** 3, kyunki screener ka faisla asli Claude leta hai.
- **Kaun:** Founder.
- **Steps (F6):** Pehle profile bharo. **Ek naye number se** pehla message bhejo: `Jio recharge offer, ₹239 me 28 din validity`.
- **Pass:** Sales reply na aaye. Lead dikhe "not an enquiry" jaisi notice ke saath.
- **Fail ka matlab:** Reply aa jaye to screener ka faisla galat hai, message Claude ko do. **Abhi yeh expected hai:** usi number se doosra message bheja to AI jawab de dega. Yeh bug #4 hai.
- **Kharcha/time:** 5 min.
- **Status:** Faisla nakli par (3 Nov). Asli Claude se **kabhi nahi chala**.

### E. Owner ka WhatsApp

#### E1. Owner alert
- **Kya:** Hot lead par owner ko WhatsApp aaye. WhatsApp fail ho to email.
- **Method:** 3, phir 5.
- **Kaun:** Founder.
- **Steps:** F5 mein hot message bhejo. Phone aur email dono dekho.
- **Pass:** Sandbox par alert WhatsApp **ya** email par aaye. Asli number (P3) par WhatsApp par hi aaye.
- **Fail ka matlab:** Alert hamesha template se jata hai (`alertSalesperson.ts:182`). Sandbox par template na chale to email par aana sahi behaviour hai. Dono na aayein to Resend aur owner number dekho. Lead par "failed" event hoga.
- **Kharcha/time:** F5 mein shamil.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### E2. Nudge
- **Kya:** Owner hot lead ko handle na kare to 30 min par phir yaad dilaye, aur handle karne par ruk jaye.
- **Method:** 2, phir 5 ek baar.
- **Kaun:** Claude. Founder P3 mein.
- **Steps:** Din mein test karo, kyunki default quiet hours 21:00 se 09:00 IST hain. Alert ke baad 35 min kuch mat karo. Phir alert par `called` bhejo, aur 35 min dekho.
- **Pass:** 30 min par doosra alert aaye. `called` ke baad koi nahi.
- **Fail ka matlab:** Nudge sirf WhatsApp alert ke baad chalta hai. Email alert ke baad nudge nahi aata, yeh code ka design hai (`alertSalesperson.ts:141`). Yaad rahe, sandbox par nudge shayad na chale.
- **Kharcha/time:** 2 templates, 1 ghanta.
- **Status:** Nakli par proved, schedule aage laakar (3 Nov). Asli wait **kabhi nahi hua**.

#### E3. Owner commands: won, lost, called, snooze
- **Kya:** Owner ek shabd bheje aur lead ka status badle.
- **Method:** 1 (chala), 2, 3.
- **Kaun:** Claude local. Founder F5.
- **Steps:** Alert ko long-press karke Reply karo. `won` bhejo. Doosre hot lead par `lost`, teesre par `called`, chauthe par `snooze`. Phir `ok` bhejo.
- **Pass:** Status `CONVERTED`, `DISQUALIFIED`, `QUALIFIED` ho. `snooze` par status na badle. `ok` par jawab aaye ki grahak ko nahi gaya.
- **Fail ka matlab:** Ack na aaye to owner ka 24 ghante ka window band hai, ya job fail hua. Is job par retry nahi hai (bug #9). Galat lead badle to turant batao.
- **Kharcha/time:** 15 min.
- **Status:** `parseCommand` ke unit tests chale (5 Nov). `ok` wala fix `24a90ab` aur `c1ada7e` mein hai, end-to-end nahi chala. Poora flow nakli par (3 Nov). Asli **kabhi nahi chala**.

#### E4. Relay
- **Kya:** Owner ka sentence grahak ko jaye, aur AI us lead par ruk jaye.
- **Method:** 3.
- **Kaun:** Founder.
- **Steps:** Alert ko quote karke likho: `Sir kal 11 baje aa jaiye`.
- **Pass:** Grahak ko message aaye. Owner ko ack aaye. Dashboard mein dikhe. AI aage jawab na de.
- **Fail ka matlab:** "Could not deliver" aaye to 24 ghante ka window band hai. Voice note relay **nahi hota**, chupchap chhut jata hai (bug #14).
- **Kharcha/time:** 5 min.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### E5. Human takeover
- **Kya:** Insaan reply kare to AI ruke, sirf us lead par.
- **Method:** 3 (dashboard aur relay). Coexistence echo sirf mock par ho sakta hai, section 5 dekho.
- **Kaun:** Founder.
- **Steps:** Lead page par compose box se reply bhejo. Grahak ke phone se message bhejo. Dashboard dekho. Doosri lead se bhi message bhejo.
- **Pass:** Message save ho, AI jawab na de. Doosri lead par AI chalta rahe. Badge dikhe.
- **Fail ka matlab:** AI bhi bole to do awaazein ho jayengi. Pilot roko.
- **Kharcha/time:** 10 min.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### E6. `ai on` aur hand-back
- **Kya:** Owner AI wapas chalu kare. Grahak 30 min wait kare to AI khud le le.
- **Method:** 3.
- **Kaun:** Founder.
- **Steps:** Paused lead par: grahak se message bhejo, phir owner se `ai on`, ya lead page par **Let AI continue**. Doosri lead par: pause karo, grahak se message bhejo, 31 min kuch mat karo.
- **Pass:** Pehle mein AI turant jawab de. Doosre mein 30 min baad AI jawab de aur owner ko bataye.
- **Fail ka matlab:** Grahak chupchap wait karta rahega. Worker aur `/settings/nudges` ki setting dekho.
- **Kharcha/time:** 45 min.
- **Status:** Nakli par proved (3 Nov). Asli 30 min ka wait **kabhi nahi hua**.

### G. Messy cases

#### G1. STOP
- **Kya:** STOP bolne wale ko dobara koi message na jaye.
- **Method:** 1 (chala), 2, 3.
- **Kaun:** Claude. Founder F6, sirf extra number se.
- **Steps:** Lead wale extra number se bhejo: `STOP`. Phir owner se relay bhejo. Phir us number se form bharo. Doosre number se: `message mat karo`. Teesre se: `call mat karo`.
- **Pass:** Pehle do number ko kuch na jaye. Relay par owner ko "🚫 Not sent" aaye. `call mat karo` STOP **nahi** maana jaye, AI reply kare.
- **Fail ka matlab:** STOP ke baad message gaya to WhatsApp policy aur number rating ka risk hai. **Pilot roko.**
- **Yaad rahe:** Yeh number us client ke liye hamesha ke liye band ho jayega.
- **Kharcha/time:** 15 min.
- **Status:** Fix `642d332`, `24a90ab` ke unit tests chale. Pichhla run nakli par FAIL tha (3 Nov). Asli **kabhi nahi chala**.

#### G2. Phone formats
- **Kya:** Ek number ke alag format ek hi lead banayein.
- **Method:** 1 aur 2.
- **Kaun:** Claude.
- **Steps:** C2 mein: `9813012345`, `09813012345`, `919813012345`, `+91 98130 12345`, `+91-98130-12345`.
- **Pass:** Ek hi lead, `+919813012345` format mein.
- **Fail ka matlab:** Duplicate threads, aur STOP match na hona.
- **Kharcha/time:** C2 mein shamil.
- **Status:** Nakli par proved (3 Nov).

#### G3. Voice note ya photo
- **Kya:** Non-text message khoye nahi. Owner ko dikhe, AI na jawab de.
- **Method:** 3, kyunki Gupshup ka asli audio format docs mein nahi mila.
- **Kaun:** Founder.
- **Steps (F6):** Naye number se pehla message voice note bhejo. Purani lead se photo bhejo.
- **Pass:** Dono jagah "[voice note]" ya "[photo]" dikhe, "🎤 Voice note or media" badge ke saath. AI jawab na de.
- **Fail ka matlab:** Lead na bane to payload ka `type` alag hai. Log Claude ko do.
- **Kharcha/time:** 10 min.
- **Status:** Fix `4048f9f` ka unit test. Pehle nakli par FAIL tha (3 Nov). Asli **kabhi nahi chala**.

#### G4. Duplicate lead
- **Kya:** Same lead do baar aaye to ek hi bane, ek hi message jaye.
- **Method:** 2, kyunki parallel requests script se hi hoti hain.
- **Kaun:** Claude.
- **Steps:** C2 mein: same `providerLeadId` 2 baar aur 20 ek saath. Same phone 2 source se. Same phone 8 ek saath.
- **Pass:** Ek row, ek template.
- **Fail ka matlab:** Abhi yeh fail hoga, 2 template aur 8 rows (bug #6, #7). Normal use mein kam hota hai, par double submit par ho sakta hai.
- **Kharcha/time:** C2 mein shamil.
- **Status:** Sequential nakli par proved. Parallel nakli par FAIL (3 Nov), aur code mein koi fix nahi dikha.

#### G5. Doosri enquiry
- **Kya:** 24 ghante mein usi number ki doosri enquiry ka text bache.
- **Method:** 2 aur 4.
- **Kaun:** Claude. Founder F3 ke saath dekh sakta hai.
- **Steps:** Ek number se form bhejo: `kitchen ka rate`. Phir usi se: `wardrobe bhi chahiye`. Lead page dekho.
- **Pass:** Ek lead. Dono baatein dikhein ("Later enquiry").
- **Fail ka matlab:** Grahak ki baat khoyi. Claude ko do.
- **Kharcha/time:** 2 min.
- **Status:** Fix `1d4debc`, sirf helper ka unit test. Pehle nakli par FAIL (3 Nov).

### H. Booking aur daily messages

#### H1. Booking
- **Kya:** Hot lead ko sirf owner ke allowed slot mile, aur number bhejkar book ho.
- **Method:** 2, phir 3.
- **Kaun:** Claude. Founder F6.
- **Steps:** `/settings/booking` kholo. **+ Add a window** se time daalo. **Save booking settings** dabao. Hot message bhejo. Slot list aaye to `2` bhejo. Owner se `cancel` bhejo.
- **Pass:** Slot window ke andar hon. `2` par confirm aaye. `cancel` par grahak ko batayi jaye.
- **Fail ka matlab:** Window ke bahar slot aaye to owner ka commitment galat jayega. Claude ko do.
- **Kharcha/time:** 15 min.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### H2. Appointment reminders
- **Kya:** Slot se 24 ghante aur 2 ghante pehle reminder.
- **Method:** 2. Asli ke liye 5, 2 din ka wait.
- **Kaun:** Claude. Founder pilot mein dekhe.
- **Steps:** P4 mein ek asli booking karo, 26+ ghante aage ki.
- **Pass:** Dono reminder ek ek baar aayein.
- **Fail ka matlab:** Window band hone par template chahiye. `velolead_appointment_reminder` approved na ho to reminder chup rehta hai, yeh design hai. Do reminder aayein to bug #20.
- **Kharcha/time:** 1-2 templates, 2 din.
- **Status:** Nakli par proved, duplicate job par FAIL (3 Nov). Asli **kabhi nahi chala**.

#### H3. Daily agenda
- **Kya:** Subah 08:00 IST par owner ko din ka agenda.
- **Method:** 2. Asli ke liye P4.
- **Kaun:** Claude. Founder P4.
- **Steps:** Aaj ki booking rakho. Agle din 08:00 IST ke baad WhatsApp dekho.
- **Pass:** Ek agenda aaye, sahi time ke saath.
- **Fail ka matlab:** Free-form hai to owner ka 24 ghante ka window band hone par jayega nahi. Worker aur window dekho.
- **Kharcha/time:** Agle din tak.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### H4. Warm digest
- **Kya:** Shaam 18:00 IST par warm leads ka ek summary.
- **Method:** 2. Asli ke liye P4.
- **Kaun:** Claude. Founder P4.
- **Steps:** Din mein ek warm reply karwao. 18:00 IST ke baad dekho.
- **Pass:** Ek digest. Sahi ginti.
- **Fail ka matlab:** H3 jaisa.
- **Kharcha/time:** Ek din.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

### I. Billing

**Pehle yeh:** Razorpay test mode free hai, par `.env.local` mein live keys hain aur live site par shayad live keys hain. Test mode ke liye alag test keys, test plans aur public URL chahiye. Razorpay docs saaf nahi kehte ki plans aur webhooks har mode mein alag hote hain. Aam taur par alag hi maano, aur dashboard par confirm karo. Isliye do raaste hain:
- **Raasta A (free):** Claude local app ko test keys aur tunnel ke saath chalaye (section 4 ka C5).
- **Raasta B (asli):** P2, khud ₹1,499.

#### I1. Checkout
- **Kya:** Sahi plan, sahi amount.
- **Method:** 5, kyunki plan ka amount Razorpay mein hai, code mein nahi.
- **Kaun:** Founder.
- **Steps (P2):** F3 wale account se `/billing` kholo. Starter monthly chuno. Razorpay page par amount dekho. Pay karo.
- **Pass:** ₹1,499 hi dikhe aur kate.
- **Fail ka matlab:** Galat amount ho to Razorpay plan galat hai, kisi ko bechne se pehle theek karo. "Talk to us" dikhe to `RAZORPAY_PLAN_STARTER_MONTHLY` set nahi hai.
- **Kharcha/time:** ₹1,499, 5 min.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### I2. Webhook
- **Kya:** Payment ke baad plan Active ho.
- **Method:** 5 aur 2.
- **Kaun:** Founder. Signature aur duplicate Claude.
- **Steps:** P2 ke baad Razorpay → **Webhooks** mein delivery dekho.
- **Pass:** 200. Plan Active. Notes mein `orgId` aur `planKey`.
- **Fail ka matlab:** 401 ho to secret galat hai. 500 ho to `RAZORPAY_WEBHOOK_SECRET` set nahi hai.
- **Kharcha/time:** P2 mein shamil.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### I3. Safety net
- **Kya:** Paisa kata par webhook na aaya, to Billing page kholne par Active ho.
- **Method:** 2. Live par ise jaan-boojh kar nahi karna.
- **Kaun:** Claude.
- **Steps:** C2 mein: webhook mat bhejo, nakli Razorpay "paid" kahe, `/billing` kholo.
- **Pass:** Active ho. Doosri org ka subscription refuse ho.
- **Fail ka matlab:** Paying grahak locked rahega.
- **Kharcha/time:** C2 mein.
- **Status:** Nakli par proved (3 Nov).

#### I4. Plan switch
- **Kya:** Plan badle to purana band ho, aur do baar charge na ho.
- **Method:** 2, phir test mode.
- **Kaun:** Claude.
- **Steps:** C5 mein Starter se Growth karo. Razorpay par dono subscription dekho.
- **Pass:** Naye ke active hone par purana cancelled ho.
- **Fail ka matlab:** Grahak se double paisa. **Launch blocker.**
- **Kharcha/time:** Test mode free.
- **Status:** Sirf unit tests (`planCheckout`). Poora flow **kabhi nahi chala**. 3 Nov report mein iska alag run nahi mila.

#### I5. Cancel
- **Kya:** Cancel par Razorpay par band ho, access rukhe.
- **Method:** 5.
- **Kaun:** Founder.
- **Steps (P2):** `/billing` par **Cancel subscription** dabao. Razorpay par dekho. Phir Razorpay → **Payments** se refund karo.
- **Pass:** Razorpay par cancelled. Refund dikhe. Plan ka access code ke hisaab se ruke.
- **Fail ka matlab:** Agar cancel Razorpay tak na pahunche to grahak ko charge hota rahega. Turant dashboard se band karo.
- **Kharcha/time:** P2 mein.
- **Status:** Nakli par proved (3 Nov). Asli **kabhi nahi chala**.

#### I6. Ruki leads payment ke baad
- **Kya:** Trial khatam hone par ruki leads, payment ke baad contact hon.
- **Method:** 2.
- **Kaun:** Claude.
- **Steps:** C2 mein: expired org par lead bhejo. Activation event bhejo.
- **Pass:** 7 din ke andar ki lead ko template jaye.
- **Fail ka matlab:** Fix `1d4debc` naya hai, sirf unit test hai. **Yeh bhi check karo:** pause ke dauraan aaya reply dobara classify nahi hota (bug #5).
- **Kharcha/time:** C2 mein.
- **Status:** Pehle nakli par FAIL (3 Nov). Fix ke baad **poora nahi chala**.

#### I7. Cap
- **Kya:** Cap par outreach ruke, lead rahe, kharcha zero. Trial cap 150 lead.
- **Method:** 2.
- **Kaun:** Claude.
- **Steps:** C2 mein: cap tak leads banao, ek aur bhejo, reply bhi bhejo.
- **Pass:** Lead dikhe. "⏸ Monthly cap" badge. 0 sends. 0 Claude calls.
- **Fail ka matlab:** Kharcha khula hai.
- **Kharcha/time:** C2 mein.
- **Status:** Nakli par proved (3 Nov).

### J. Security aur data

#### J1. Tenant isolation
- **Kya:** Ek client ka data doosre ko kabhi na dikhe.
- **Method:** 2, phir 4 ek chhota check.
- **Kaun:** Claude. Founder ek baar live par.
- **Steps (founder):** Do alag accounts banao. Account A ki kisi lead ka URL Account B ke login mein kholo.
- **Pass:** Lead na dikhe.
- **Fail ka matlab:** **Sab band karo aur turant batao.**
- **Kharcha/time:** 1 trial slot aur, 10 min.
- **Status:** Nakli par proved (3 Nov, har route aur action). Live par **kabhi nahi chala**.

#### J2. Webhook signature
- **Kya:** Nakli request reject ho.
- **Method:** 2. Live par sirf un routes par jo pehle signature dekhte hain.
- **Kaun:** Claude.
- **Steps:** C2. Live ke liye C6.
- **Pass:** 401 ya 403.
- **Fail ka matlab:** Koi bhi nakli lead ya nakli payment bhej sakta hai.
- **Kharcha/time:** ₹0.
- **Status:** Local nakli par proved. Live par Razorpay, Resend, email 401 aaye (3 Nov). Meta routes par 500 (env missing).

#### J3. Rate limit
- **Kya:** 31vi request ruke. Office ki ek hi IP se form na tute.
- **Method:** 2. Live par mat karo, yeh live DB mein likhta hai.
- **Kaun:** Claude.
- **Steps:** C2 mein 33 posts.
- **Pass:** 30 pass, 3 par 429.
- **Fail ka matlab:** Kharche ka risk.
- **Kharcha/time:** C2.
- **Status:** Nakli par proved (3 Nov). Yeh `clientIp` Render ke ek proxy ko maanta hai. Render par asli IP sahi aati hai ya nahi, UNVERIFIED.

#### J4. CSV
- **Kya:** Export sirf apni org ka, formula safe, Hindi theek.
- **Method:** 2, phir 4.
- **Kaun:** Claude. Founder ek baar Excel mein.
- **Steps:** `/leads` par export link dabao. Excel mein kholo.
- **Pass:** Sirf apni leads. Hindi naam theek. Koi formula na chale.
- **Fail ka matlab:** Hindi ulti dikhe to Excel encoding ka maamla. Baaki bug.
- **Kharcha/time:** 5 min.
- **Status:** Nakli par proved (3 Nov). Asli Excel **kabhi nahi chala**.

#### J5. Report link
- **Kya:** Link bina login khule, forged na chale.
- **Method:** 4.
- **Kaun:** Founder.
- **Steps:** `/analytics` par **Share this report** se link banao. Incognito mein kholo. Link ka aakhri akshar badal kar kholo.
- **Pass:** Pehla khule, doosra 404.
- **Fail ka matlab:** Forged link chale to data leak hai. **Abhi yeh bhi jaan lo:** link kabhi expire nahi hota aur revoke nahi hota (bug #11).
- **Kharcha/time:** 3 min.
- **Status:** Nakli par proved (3 Nov). Revoke FAIL.

### K. Reliability

#### K1. Worker band
- **Kya:** Worker mare to leads save rahein, health batae, aur wapas aane par message jaye.
- **Method:** 2, phir 5 (P1 ke baad).
- **Kaun:** Claude. Founder Render par.
- **Steps (P1 ke baad):** Render par worker **Suspend** karo. 2 minute baad `https://velolead.in/api/health/worker` kholo. Test client par form bharo. Worker **Resume** karo.
- **Pass:** Suspend par 503. Lead save hokar `NEW` rahe. Resume par seconds mein message. Uptime monitor alert de.
- **Fail ka matlab:** 503 na aaye to monitor bekaar hai. Message na jaye to lead atak rahi hai, turant Claude ko do.
- **Kharcha/time:** 1 template, 15 min.
- **Status:** Nakli par proved (3 Nov, heartbeat 79s par 503). Render par **kabhi nahi chala**.

#### K2. Database restart
- **Kya:** DB blip ke baad web aur worker khud theek hon.
- **Method:** 2 hi. Supabase par yeh mat karo.
- **Kaun:** Claude.
- **Steps:** C2: local Postgres band karo, form bhejo, chalu karo, form bhejo. Web boot ke waqt DB band wala case bhi.
- **Pass:** Outage mein 500, aur lead par `enqueue_failed` badge jahan lead bani. Wapas aane par bina restart nayi lead chale.
- **Fail ka matlab:** Fix `1d4debc` toota hai.
- **Kharcha/time:** C2.
- **Status:** Pehle FAIL (3 Nov). Fix ke baad sirf `retryableStart` ka unit test. **Poora nahi chala.**

#### K3. Deploy ke waqt job
- **Kya:** Deploy par chalta job poora ho, double message na jaye.
- **Method:** 5 sahi tareeka. Windows par SIGTERM asli jaisa nahi chalta.
- **Kaun:** Founder deploy karega, Claude log padhega.
- **Steps (P1 ke baad):** Ek chhota commit deploy karo. Deploy ke dauraan test client par 3 form bharo.
- **Pass:** Teeno ko ek ek message. Render log mein "Worker stopping".
- **Fail ka matlab:** Do message aayein to hard kill hua. Code ke comment ke hisaab se crash par repeat accepted hai, deploy par nahi. Render ka 30 second wala grace period maine docs par verify nahi kiya.
- **Kharcha/time:** 3 templates, 15 min.
- **Status:** **Kabhi nahi chala.**

#### K4. Retries khatam
- **Kya:** Provider lamba down rahe to lead par saaf notice ho.
- **Method:** 2. Lagbhag 15.5 min ka asli wait, ya schedule aage laakar.
- **Kaun:** Claude.
- **Steps:** C2 mein nakli provider down rakho. Form bhejo. Retries khatam hone do.
- **Pass:** "⚠ Message not sent" badge. Lead save.
- **Fail ka matlab:** Lead chupchap atak rahi hai.
- **Dhyan rahe:** Badge aata hai, par provider theek hone par lead khud contact nahi hoti. Owner ko call karna padega. Yeh screen par likha hai.
- **Kharcha/time:** C2.
- **Status:** Pehle FAIL (3 Nov). Fix `4048f9f` ka **poora run nahi hua**. Isse judi ek kami bug #9 mein hai.

### L. Screens par likhe promises

**Method:** 1 aur 4. **Kaun:** Founder ko padhna hai, Claude code se milata hai. **Steps:** Har row ki screen kholo, likha hua padho, column se milao. **Fail ka matlab:** Bechne se pehle copy badlo. **Kharcha:** ₹0, 20 min.

| Promise | Kahan | Aaj ka sach | Saboot |
|---|---|---|---|
| "Answered in under a minute", "day or night" | Landing `page.tsx:37,80`, About `:23` | **Abhi FALSE** jab tak P1 nahi. Paid ke baad C2 se prove karo | Render docs, 3 Nov naap |
| "No card required", 7 din, pehle 30 | Landing `:92` | Code TRUE, asli signup baaki | `trialOffer.ts:21` |
| Starter ₹1,499, Agency 3 ₹8,499 | Landing | Code TRUE. Razorpay amount UNVERIFIED, `npm run smoke` milata hai | `planTiers.ts` |
| "Pay yearly, two months free" | Landing `:114` | UNVERIFIED, Razorpay yearly plan dekho | |
| "About ₹0.14 a message" | Channels `:226`, Billing `:468` | UNVERIFIED. Meta ke page par India rate nahi, CSV mein hai. Marketing category hui to zyada | Meta pricing |
| "Replies free for first 1,000 a month, then charged" | Channels `:227`, Billing `:469` | **TRUE** Meta ke hisaab se, 1 Oct 2026 se | Meta pricing |
| "₹100–200 at 100 leads" | Channels `:232` | UNVERIFIED. Gupshup ka apna fee alag ho sakta hai, docs mein rate nahi | |
| "We add no markup" | Channels `:237` | TRUE. Velolead message ka paisa nahi leta | Code |
| "Most numbers go live the same day" | Channels `:281` | UNVERIFIED | P3 mein naapo |
| "Usually minutes" aur "few hours" | Channels `:554` aur `:695` | **Aapas mein alag**. UNVERIFIED | P3 mein naapo |
| "Only ready leads are sent to you" | Landing | Code TRUE. Sachai P4 se | D1 |
| Phone flags | About `:26` | Code mein heuristic. Nakli par proved. "Fake" pakka nahi, sirf shak | `checkReachability.ts` |
| Website form, Google, WhatsApp | Landing `:34` | Form fix ho gaya, deploy check karo. Google UNVERIFIED | B1, B2 |
| 3 min setup | `CLAUDE.md`, pitch | **FALSE**. `FIRST_CUSTOMER.md` khud 90 min + Meta wait kehta hai | |

Is table ko dobara padhna zaroori hai, kyunki doosra session copy badal raha hai.

### M. Phone par dashboard

- **Kya:** Owner phone se leads dekh sake, reply kar sake, plan dekh sake.
- **Method:** 4, asli phone. 3 Nov ka run sirf browser ki phone width thi.
- **Kaun:** Founder.
- **Steps (F7):** Apne phone ke Chrome mein `https://velolead.in` kholo, login karo. Yeh karo: Leads list, ek lead kholna, reply bhejna, **More** menu, Billing, Agency, client settings. WhatsApp alert ka link tap karo.
- **Pass:** Kuch kate nahi. Side-scroll na ho. Button angoothe se dabe. Alert ka link sahi lead khole.
- **Fail ka matlab:** Screenshot Claude ko do. **Ek baat:** alert ka view link hamesha `/leads/{id}` banata hai (`alertSalesperson.ts:173`). Agency login se client ki lead ka yeh link kaam karta hai ya nahi, yeh zaroor dekho.
- **Kharcha/time:** ₹0, 15 min.
- **Status:** Width par nakli login se proved (3 Nov). Asli phone **kabhi nahi chala**.

### F5. Sandbox loop ke poore steps

Yeh kai features ek saath test karta hai: B6, D1, D2, E1, E3.

**Pehle:** `/api/health/worker` par 200 dekho. Client ki profile bhar lo. Khali profile par screener ko sab kuch lead maanne ko bola gaya hai (`prompts/screenInbound.ts:45-50`).

1. `https://apps.gupshup.io/whatsapp/dashboard` kholo. Authenticator se MFA karo. Backup codes save karo.
2. App banao. **Go Live mat dabana.** Gupshup docs ke hisaab se naam kam se kam 6 akshar, bina space. App 60 din use na ho to delete ho sakti hai.
3. App name, API key aur sandbox number note karo.
4. Velolead mein test client ki **Settings** kholo. **Paste them here** dabao. Teeno daalo.
5. Callback URL copy karo. Gupshup app ke webhook/callback field mein paste karo. Field kahan hai, docs mein nahi mila, dashboard mein dhoondho.
6. Client ka owner number apna phone rakho.
7. **Apne owner phone se sandbox number ko bhi opt-in karo aur ek message bhejo.** Owner ko jawab free-form jata hai, is ke liye window khula chahiye.
8. Doosre phone se Gupshup ka opt-in keyword bhejo. Keyword docs mein nahi, dashboard par dekho.
9. Bhejo: `kitchen ka rate kya hai?`
10. Reply padho. Phir: `Kal subah call kar lena, ready hoon`
11. Alert aane par use quote karke `won` bhejo.

**Pass, order mein:** Lead seconds mein dikhe. Reply Hinglish mein aaye. Score bane. Alert aaye, WhatsApp ya email par. `won` ke baad lead Won dikhe.

**Fail ka matlab:**
- Lead na dikhe: callback URL ya worker.
- Lead dikhe, reply na aaye: Claude key ya worker. **Lead par is ka koi badge nahi aayega** (bug #8). Render log dekho.
- Alert email par aaye: yeh sandbox mein normal ho sakta hai. Template sandbox par chalta hai ya nahi, UNVERIFIED.
- `won` ka jawab na aaye: owner ka step 7 chhoot gaya.

**Yeh test kya prove nahi karta:** Form lead ko pehla template. Woh sirf P3 mein hoga.

---

## 4. Claude ke karne wale tests

Yeh list kisi bhi Claude session ko de sakte ho.

**Sabke liye rules:**
- Pehle `git log --oneline -3` dekho aur commit likho.
- `.env.local` kabhi live mat use karo. Saaf export `git -c core.autocrlf=false archive HEAD` se scratchpad mein banao, uske andar nakli `.env.local` rakho, aur `node_modules` ko junction se jodo.
- Windows PowerShell 5.1 mein env ko `''` set karne se woh **hat jaata hai**, blank nahi hota, aur `--env-file` asli value load kar leta hai. Is session mein yeh hua. DB override chala, par baaki keys load ho gayi. Isliye nakli `.env.local` wala export hi use karo.
- Junction hatane ke liye sirf `(Get-Item path).Delete()` use karo. `rm -rf` asli `node_modules` mita sakta hai.
- Live DB, asli message, asli payment nahi.

| # | Test | Kaise | Pass | Time |
|---|---|---|---|---|
| C1 | Type-check aur fast tests | Export mein `npx tsc --noEmit --incremental false`, `npm test` | 0 errors, 0 fail. CI jaise env mein 1 skip expected hai | 5 min |
| C2 | Poora pipeline dobara | Local Postgres, throwaway DB. `DATABASE_URL`, `DIRECT_URL` local. Web aur worker export se. Nakli WhatsApp server `apiBaseUrl` ke zariye (localhost ke liye `GUPSHUP_ALLOW_LOCAL_MOCK=true` chahiye), nakli Claude, Razorpay, Resend. DB host print karo, local na ho to ruk jao. `PROMPT_full_test_pass.md` ka Phase 3 chalao | Report ke saare purane FAIL dobara dekho. Saboot row, event, mock request se | 2-3 ghante |
| C3 | Integration tests | Local DB par `npm run test:integration`, env override ke saath, pehle code padho | 8/8 | 10 min |
| C4 | Accuracy harness | Local DB aur asli Claude key sirf process memory mein. `npm run test:accuracy`. Founder se poochh kar | Classification, routing, reachability numbers | 15 min, lagbhag ₹30 |
| C5 | Razorpay test mode | Founder test keys aur test plans banaye. Local app + tunnel + test webhook. Cards docs se. **Charge this now** se aage ka charge. Plan switch, halt, cancel | I1-I6 test mode mein. Docs: test token 3 din chalta hai. UPI mandate test ho sakta hai ya nahi, docs mein nahi | 1-2 ghante |
| C6 | Live, sirf safe | Founder ki permission se. GET aur bad-signature POST sirf un routes par jo signature pehle dekhte hain. Gupshup, Google aur inbound par nahi, kyunki woh pehle rate-limit row likhte hain | Codes 3 Nov se milen | 15 min |
| C7 | Promises table | Section 3-L ko latest code se milao | Har row ka file:line | 30 min |
| C8 | Parallel aur crash | 20 parallel, 8 parallel, worker hard kill, deferred job crash | Bugs #6, #7, #9 confirm ya reject | C2 mein |
| C9 | Behaviour tests likhna (founder ke kehne par) | Neeche ka gap dekho | | Alag kaam |

### `npm test` mein kya sach mein chalta hai

- **Fast tier (`npm test`):** 52 files. Commit `c1ada7e` par 496 tests. CI yahi chalata hai, sirf `main` par push aur PR par.
- **Integration (`npm run test:integration`):** 6 files, 8 tests (3 Nov): `orgStats.equiv`, `repStats.equiv`, `leadTrend`, `cronLock`, `quotaLockDb`, `rateLimit`. Yeh asli DB chahte hain. **CI aur `npm test` inhe nahi chalate.**
- **Accuracy:** alag, asli Claude aur DB. CI mein nahi.
- **Skip:** `tests/tenantSafety.test.ts:27` ka Gupshup callback token test `INBOUND_REPLY_SECRET` ke bina skip hota hai. CI mein yeh set nahi hai. Yaani CI mein yeh test **kabhi nahi chalta**.
- **Windows:** 3 Nov ko CRLF par do test fail hote the. Aaj working tree par 0 fail aaya.
- **Har test file kisi script mein hai.** Koi file chhooti nahi.

### Asli behaviour chalane wale tests (sirf pure functions)

Yeh code ko sach mein chalate hain, par DB, queue ya provider ke bina, ya unki nakal ke saath:

`booking`, `leadsCsv`, `istMonth`, `nudgeConfig`, `billingScope`, `requireManagedOrg`, `findLead`, `quotaLock`, `gupshupProvider`, `gupshupOnboarding`, `gupshupTemplates`, `gupshupTemplateIds`, `websiteForm`, `selfManagedTemplates`, `templateStatus`, `ingestRecovery`, `indiaMartDate`, `inboundScreener`, `reconcileSubscriptions`, `detectFacebook`, `normalizeInboundEmail`.

### Source text padhne wale tests

Yeh `readFileSync` se code ka text padhte hain. Ya to poori file aise hai, ya kuch tests:

- **Kaafi hisse mein text par:** `whatsappConnectFlow`, `dashboardCopy`, `publicHome`, `agencyLeadDetail`, `clientLifecycle`, `clientSetup`, `checkoutTotalCount`, `billingPlanFallback`, `subscribedNotice`, `ownerEnvFallback`, `metaFallback`, `trialOffer`.
- **Mix (kuch asli, kuch text):** `humanTakeover`, `handBack`, `ownerNotify`, `ownerAlertEmail`, `tenantSafety`, `whatsappInbound`, `auditRegression`, `widgetKey`, `resendInbound`, `planCheckout`, `syncSubscriptionFromRazorpay`, `billingSafetyNet`, `graphRedaction`, `sellPath.*`.
- `sellPath.*` aur baaki mein kam se kam 34 test naam mein `[source]`, `[ordering]` ya `[read]` likha hai.

Ginti `grep` se hai, har test line by line nahi padha.

### Sabse badi seekh

`npm test` mein **koi test `handleNewLead`, `qualifyLead`, `ingestLead`, `handleInboundMessage` ya `processOwnerCommand` ko sach mein nahi chalata.** `processOwnerCommand` se sirf `parseCommand` chalta hai. Baaki ka sirf source text padha jaata hai. Isliye 496 green ka matlab yeh nahi ki pipeline chalti hai. **Sirf C2 yeh batata hai.**

---

## 5. Jo test nahi ho sakta, aur kyun

| Kya | Kyun | Kab |
|---|---|---|
| **Ek hi number par do provider ek saath** | Code mein ek org ka ek hi WhatsApp account hai. Meta docs kehte hain number ko Cloud API par laane ke liye purana account delete karna padta hai, ya partner ke zariye coexistence. Gupshup console docs kehte hain naya webhook purane ka URL overwrite karta hai. Do provider ka ek saath ka koi officially documented raasta mujhe nahi mila. **Isliye Gupshup aur Meta ko ek hi number par compare mat karna.** | Kabhi nahi. Do alag number lo |
| Purane number par coexistence | Sirf Tech Provider ya partner ke zariye. Channels par "Coming soon" hai | Tech Provider ke baad |
| Coexistence echo asli phone se | Upar wali wajah | Tech Provider ke baad. Abhi sirf mock |
| Meta Lead Ads live | `META_*` live par set nahi lagte, app review baaki | App review ke baad. Tareekh nahi |
| 1-click Gupshup | Partner access aur business doc baaki, "Coming soon" | Baad mein |
| Number quality rating, messaging limit, template ka auto re-category | Sirf asli traffic par Meta se aata hai | P4 aur aage |
| Sandbox par form lead ko template | Docs saaf nahi; sandbox app Meta approved template ka raasta nahi lagta. UNVERIFIED | P3 |
| Google aur Gupshup ka retry time | Docs mein timeout aur retry schedule nahi. Google 5xx par retry bolta hai. Gupshup kuch nahi kehta | Asli run mein bhi pakka nahi hota |
| Meta ka webhook retry | Docs: 7 din tak retry, duplicate aa sakte hain. Timeout nahi likha | Mock par hi |
| Razorpay ka retry schedule | Docs mein nahi | Pakka nahi |
| Sote hue web par lead khoti hai ya nahi | Har provider alag. Bina paid kiye mapna bekaar hai | P1 ke baad zaroorat nahi |
| Supabase restart | Live DB. Mana hai | Sirf local (K2) |
| Live DB ke counts aur `npm run smoke` Claude se | Rule se mana hai | Founder F2 mein |
| Asli 24 ghante ke window aur 1 din ke follow-up | Time lagta hai | P4 mein chupchap dekho |
| AI ke har jawab ki guarantee | Model har baar alag bolta hai. Sirf sampling ho sakti hai | P4 mein roz padho |
| Business docs: Udyam, Meta verification | Yeh test nahi, kaam hai. Memory ke hisaab se Udyam par galat naam hai | Founder |

---

## 6. Purane docs mein kya galat hai

**Bhrosa mat karo:** Jo doc "PROVEN" kehta hai, woh 305-test ke zamane ka hai.

### `TESTING_TODAY.md`
- **B4** usi number par spam bhejta hai. Lead pehle se ho to screener nahi chalta (`handleInboundMessage.ts:219`). Naya number chahiye.
- **"Free, no payment method"**: Gupshup docs wallet se charges kehte hain. UNVERIFIED, F5 mein dekho.
- **B1 ka `www.gupshup.io` link** purana hai.
- **"Skip the templates, sandbox does not use them"** adhoora hai. Owner alert code hamesha template bhejta hai. Sandbox par alert email par aa sakta hai.
- **B3 "Your phone gets the owner alert"**: Upar wali wajah se galat ho sakta hai. Owner ko pehle sandbox ko message bhi karna hoga.
- **"Lead arriving then is lost"**: Code ke hisaab se seedha khoti nahi. Service jaagti hai aur visitor wait karta hai. Provider kitna wait karta hai, UNVERIFIED.
- **"Sunday", "22 minutes", "1 Oct" status lines** purani hain. A5 ke `VIONYX` duplicates shayad ab na hon.
- **A3 "nothing on screen would say so"**: ab FAILED event likha jaata hai.
- **Part C** mein IndiaMART, delivery fail, voice note ka zikr hi nahi hai.

### `FIRST_CUSTOMER.md`
- **Line 133:** `CLAUDE.md` 14 din kehta hai, yeh purana hai. `CLAUDE.md` ab 7 kehta hai.
- **Line 145:** 1-click Gupshup try karo. Channels par "Coming soon" hai (`WhatsAppConnect.tsx:318`).
- **Line 107-110:** "Cannot be used from the app and API at the same time". Partner ke zariye coexistence hai. Velolead se abhi nahi ho sakta.
- **Line 180:** Meta Lead Ads source. Live par abhi nahi.
- **Line 65-66, 181:** Pitch mein Facebook aur IndiaMART hai. Landing se IndiaMART hata diya gaya hai, Meta live nahi.
- **Part 4 ka "90 min" sahi hai**, par pitch ka 3 minute phir bhi kahin kahin zinda hai.

### `PRODUCTION.md`
- Sentry, rate limit, team invite aur test suite ko "baaki" kehta hai. Sab bane hue hain.
- "6 Plan IDs" aur Agency 5 se ladder. Ab Agency 3 bhi hai, 18 plan IDs.
- "MSG91/SMS audit": SMS code nahi hai.
- Legal pages ko blocker kehta hai. Ab routes hain.
- `/api/health/worker` ka monitor wala hissa sahi hai, abhi bhi karna baaki.

### `LAUNCH_READY.md`
- "305 tests": ab 496, 8 alag.
- "`trialEndsAt` ≈ 10 days": code 7 din.
- "Trial org gets Starter entitlements": ab Agency 5 + 150 lead cap.
- "All 6 send paths PROVEN" STOP ke liye: 3 Nov ko relay par galat nikla. `642d332` mein theek hua.
- "16 plan vars": ab 18.
- **"Nothing in the codebase would stop":** 3 Nov ne 7 code blockers pakde. Is line par bhrosa mat karo.
- **B1 "All 5 sources PROVEN"**: sirf normalizer chala. IndiaMART asli format par FAIL nikla tha.

### `NOTED_NOT_FIXED.md`
- **§4:** contact page placeholders. Commit `c1ada7e` mein yeh text nahi mila. Hat chuka.
- **§3:** 10 env names. List ab aur badi hai.

### `PROMPT_full_test_pass.md`
- "Read-only SELECT fine": ab ke rule mein live DB read bhi mana hai.
- `npm run smoke` ko read-only maanta hai. Woh poora read-only nahi (bug #16).
- "Before you start — pick the right number": copy ab "Read this before connecting" bhi hai.

### 3 Nov ki `TEST_REPORT.md` aur `MY_CHECKLIST.md`
- Blocker 1-7 aur H1-H5 ke fix aa chuke hain. Report abhi unhe khula kehti hai.
- Checklist item 3: Test B ab pass hona chahiye, agar deploy hua.
- Item 7: code ab dono format padhta hai. "Fail" ka matlab ab "source band" nahi.
- Item 2: `12e9a12` purana hai.
- "Windows par 2 test fail": aaj 0.
- Aage ki baat: wahan `OBJECTIONS.md` par jo likha hai, use maine dobara nahi milaya.

### `CLAUDE.md`
- "Runs all 16 jobs": commit `c1ada7e` par `JOB_NAMES` aur `boss.work` dono 17 hain. Uncommitted kaam mein 2 aur hain.
- "Live in 3 minutes": asli flow mein template approval aur callback paste lagta hai.

### `render.yaml`
- Line 134-135: "smallest agency plan ₹13,999". Agency 3 ₹8,499 hai.

---

## 7. Code mein dikhe bugs

**Sirf list. Kuch fix nahi kiya.** Line numbers commit `c1ada7e` ke.

**Saboot:** "3 Nov chala" matlab us run mein dikha aur code abhi bhi waisa hai. "Code" matlab maine sirf padha, chalaya nahi. "Docs" matlab docs se mila.

| # | Level | Problem | Kahan | Saboot |
|---|---|---|---|---|
| 1 | BLOCKER (infra, aapka faisla) | Worker laptop par `tsx watch` mein, web free plan | `render.yaml:78,141` | 3 Nov chala, F1 se confirm karo |
| 2 | HIGH | Google form mein sirf `WORK_PHONE` ya `WORK_EMAIL` ho to lead 200 ke saath chhut jaati hai. `FIRST_NAME`, `LAST_NAME` se naam bhi nahi banta | `sources/google/googleAdsSource.ts:59-61`, `api/webhooks/google/[ingestKey]/route.ts:91-94` | Code + Google docs. Work-only form Google allow karta hai ya nahi, docs saaf nahi |
| 3 | HIGH (jab Meta chalu ho) | Meta token expire par lead row hi nahi banti, reconnect par wapas nahi aati | `worker/index.ts:148-153` | 3 Nov chala |
| 4 | MEDIUM | Spam bhejne wale ke doosre message par AI jawab deta hai | `core/leads/handleInboundMessage.ts:219` | 3 Nov chala |
| 5 | MEDIUM | Pause ke dauraan aaya reply kabhi classify nahi hota. Resume sirf `firstResponseAt: null` leads leta hai. Isme ek template pa chuki hot lead ka reply khoya rehta hai. Naye mahine par cap khulne par bhi koi trigger nahi | `core/billing/resumePausedLeads.ts:38`, `core/pipeline/qualifyLead.ts:95-115` | Code |
| 6 | MEDIUM | Same provider lead 20 ek saath par 2 template | `core/leads/ensureQueued.ts:44-53`, `handleNewLead.ts:331` | 3 Nov chala |
| 7 | MEDIUM | Same phone 8 ek saath par 8 leads, 8 templates. Phone dedup par lock nahi | `core/leads/ingestLead.ts:69-71` | 3 Nov chala |
| 8 | MEDIUM | Claude down ho to hot lead WARM ban jaati hai, dobara classify nahi hoti. AI reply fail ho to lead par koi event nahi | `ai/classifier.ts:35`, `core/pipeline/qualifyLead.ts:314,326` | 3 Nov chala |
| 9 | MEDIUM | Kuch jobs par retry zero hai, kyunki pg-boss ka default 0 hai: owner command, `alert-owner` retry lane, nudge chain, aur template-wait ke baad wali first-contact job. Worker crash par template-wait lead bina badge atak sakti hai | `handleInboundMessage.ts:83`, `qualifyLead.ts:219`, `nudgeOwner.ts:147`, `handleNewLead.ts:291-294` | Code + `pg-boss` source. C8 se confirm karo |
| 10 | MEDIUM | Rejected template par bhi lead 3 ghante wait karti hai. Uncommitted kaam yahan badal raha hai | `messaging/whatsapp/waCreds.ts:86-99` | 3 Nov chala |
| 11 | MEDIUM | Report link expire ya revoke nahi hota, salesperson bhi bana sakta hai | `lib/reportToken.ts:7`, `api/analytics/share/route.ts:22` | 3 Nov chala |
| 12 | MEDIUM | Trial user apna Gupshup base URL de sakta hai. Server wahan request aur API key bhejta hai | `settings/channels/actions.ts:124,181`, `providers/gupshup.ts:90` | 3 Nov chala |
| 13 | MEDIUM | IndiaMART aur Google key plaintext mein. IndiaMART docs khud ise secret kehte hain | `sources/indiamart/actions.ts:28,37`, `sources/google/actions.ts:46` | 3 Nov chala |
| 14 | LOW | Owner ka voice note chupchap chhut jaata hai. Na relay, na ack | `handleInboundMessage.ts:74` | Code |
| 15 | LOW | Queue fail ke baad recovery wali job `originatedInbound` aur `screenedOut` kho deti hai. Spam ya inbound lead ko paid template ja sakta hai | `core/leads/ensureQueued.ts:53` | Code |
| 16 | LOW | `npm run smoke` ka comment "only reads" kehta hai, par security check live webhooks par POST karta hai, jo pehle rate-limit row likhte hain. Terminal par login emails bhi chhapta hai | `scripts/smokeTest.ts:16,81-99,151` | Code |
| 17 | LOW | IndiaMART date mein space hai, docs ke example mein nahi. Docs khud kachhe hain | `sources/indiamart/indiaMartSource.ts:103` | Code + docs. S2 se pata chalega |
| 18 | LOW | Pause se resume par inbound lead ko template milta hai, kyunki flag nahi jaata. Unka asli sawaal jawab nahi paata | `core/billing/resumePausedLeads.ts:52` | Code |
| 19 | LOW | Ek inbound message do baar aaye to do baar save. Meta docs kehte hain retry par duplicate aate hain | `core/leads/saveReply.ts:49` | 3 Nov chala + docs |
| 20 | LOW | Do same reminder jobs ek saath chalein to 2 reminder | `core/pipeline/sendAppointmentReminder.ts:104` | 3 Nov chala |
| 21 | LOW | 10,000 akshar ka naam seedha template mein. Script tag greeting ban jaata hai | `core/leads/leadName.ts:29,54` | 3 Nov chala |
| 22 | LOW | Razorpay notes ka plan aur org check nahi hote (signed event chahiye) | `core/billing/handleSubscriptionEvent.ts:173-175` | 3 Nov chala |
| 23 | LOW | DB down par public health endpoint DB host dikhata hai | `api/health/route.ts:15`, `api/health/worker/route.ts:28` | 3 Nov chala |
| 24 | LOW | Khali verify token se challenge pass | `api/webhooks/meta/route.ts:28`, `api/replies/whatsapp/route.ts:39` | 3 Nov chala |
| 25 | LOW | Opt-out event tab nahi likha jaata jab lead par koi bhi purana FAILED ho | `core/pipeline/handleNewLead.ts:213` | Code |
| 26 | LOW | Opt-out undo karne ka koi screen nahi. Galti se STOP match hua to owner kuch nahi kar sakta | `core/leads/optOut.ts`, `clientLifecycle.ts:80` | Code |
| 27 | LOW | CI mein Gupshup callback token test skip hota hai | `.github/workflows/ci.yml`, `tests/tenantSafety.test.ts:27` | Is session mein chala |
| 28 | LOW | Migrations scratch se replay nahi hoti, BOM ki wajah se | `prisma/migrations/0_init/migration.sql` | 3 Nov chala, BOM aaj dekha |
| 29 | LOW | ESLint nahi. `npm run lint` setup prompt par rukta hai | `package.json` | 3 Nov chala |
| 30 | LOW | `robots.txt` landing page bhi block karta hai. Search se koi nahi aayega | `app/robots.ts` | Code |
| 31 | LOW | Channels ki copy aapas mein alag: "usually minutes" aur "few hours" | `WhatsAppConnect.tsx:554,695` | Code |

**Purane bugs jo code mein theek dikhe (sirf unit test ya code, poora run nahi):** blank email, STOP format aur relay, send fail badge, voice note, delivery fail, IndiaMART format aur cursor, boss start retry, enqueue rethrow, job expiry 5 min, SIGTERM, doosri enquiry, ruki leads resume, owner ka `ok`, Hinglish STOP, screens ki copy. **Inhe C2 aur F-tests se confirm karna baaki hai.**

---

## 8. Sources

Docs 5 Nov 2026 ko padhe. Kuch pages lambe the aur tool ne kaate. Jahan pakka nahi, wahan UNVERIFIED likha hai.

**Gupshup**
- [Sandbox](https://docs.gupshup.io/docs/sandbox)
- [Message events](https://docs.gupshup.io/docs/message-events)
- [Onboarding guide](https://docs.gupshup.io/docs/onboarding-guide)
- [Create app quickstart](https://docs.gupshup.io/docs/quickstart-create-and-configure-access-api)
- [Wallet](https://docs.gupshup.io/docs/wallet)
- [Console webhooks](https://console-docs.gupshup.io/docs/webhooks) (search result se)
- [Coexistence](https://partner-docs.gupshup.io/docs/co-existence-closed-beta-phase) (3 Nov report se, aaj dobara nahi)
- `stag-smapi.gupshup.io` ka access-api page nahi khula. Dashboard: `https://apps.gupshup.io/whatsapp/dashboard`.
- **Docs mein nahi mila:** sandbox opt-in keyword, sandbox ki limit, callback retry, callback field ki jagah, per-message rate, monthly fee.

**Meta**
- [Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing.md)
- [Webhooks overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview)
- [Number migration](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/migrate-existing-whatsapp-number-to-a-business-account)
- [Template categorization](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization)
- **Docs mein nahi mila:** India ke rate (CSV mein hain, nahi kholi), webhook timeout.

**IndiaMART**
- [Pull API](https://help.indiamart.com/knowledge-base/lms-crm-integration-v2)
- **Nahi padh paya:** success sample aur field table, dono image hain.

**Razorpay**
- [Test subscriptions](https://razorpay.com/docs/payments/subscriptions/test)
- [Subscription webhooks](https://razorpay.com/docs/webhooks/subscriptions)
- [Test cards](https://razorpay.com/docs/us/payments/payments/test-card-details) (search result se)
- **Docs mein nahi mila:** UPI mandate test, retry schedule, test aur live plan alag hone ki baat.

**Clerk**
- [Test emails and phones](https://clerk.com/docs/guides/development/testing/test-emails-and-phones) (search result se)
- [Testing overview](https://clerk.com/docs/guides/development/testing/overview) (search result se)
- Test code `424242` development instance ke liye hai. `.env.local` ki key live hai, isliye asli email use karo.

**Render**
- [Pricing](https://render.com/pricing) (search result se)
- [Compute plans](https://render.com/docs/compute-plans) (search result se)
- [Free tier article](https://render.com/articles/platforms-with-a-real-free-tier-for-developers-in-2026) (search result se)
- Shutdown ka 30 second grace period yahan verify nahi hua.

**Google Ads**
- [Implementation](https://developers.google.com/google-ads/webhook/docs/implementation)
- [Testing](https://developers.google.com/google-ads/webhook/docs/testing)
- [FAQ](https://developers.google.com/google-ads/webhook/docs/faq)
- [Setup help](https://support.google.com/google-ads/answer/16729613?hl=en) (search result se)

**Resend**
- [email.received](https://resend.com/docs/webhooks/emails/received) (search result se)
- [Receiving webhook](https://resend.com/docs/dashboard/receiving/create-receiving-webhook) (search result se)
- [Receiving overview](https://resend.com/docs/knowledge-base/how-can-i-receive-emails-with-resend) (search result se)
- **Nahi mila:** receiving ki limit aur plan.

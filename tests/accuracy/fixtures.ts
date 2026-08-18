/**
 * ACCURACY FIXTURES — edit / expand these freely.
 *
 * This file holds the human-labeled "ground truth" for the three trust-critical
 * decisions. The runner (runHarness.ts) feeds each fixture to the REAL function
 * and compares the output to the `expected` you set here.
 *
 * How to add a case: copy any object in the relevant array, change the input and
 * the `expected`, give it a unique `id`. Keep `expected` to what a confident human
 * would decide — when the system disagrees, the runner prints the case so you can
 * judge whether the model is wrong or your label is debatable.
 *
 *   npm run test:accuracy
 */

// ─────────────────────────────────────────────────────────────────────────────
// 1. CLASSIFICATION  (classifyLead → hot | warm | cold)
// ─────────────────────────────────────────────────────────────────────────────
// `transcript` is the conversation the AI sees: OUTBOUND = our messages,
// INBOUND = the lead's replies. The classifier reads the whole thread.
// `language` controls the style instruction injected into the prompt.

export type Score = "HOT" | "WARM" | "COLD";

export interface ClassificationFixture {
  id:         string;
  language:   "HINGLISH" | "EN" | "HI";
  transcript: { direction: "OUTBOUND" | "INBOUND"; body: string }[];
  expected:   Score;
  note?:      string; // optional: why this is the label, or "borderline"
  // Optional per-fixture business context — proves the classifier is vertical-agnostic.
  // Omit it and the fixture runs under the generic default profile.
  business?:  { description: string; qualifyingTopics?: string[] };
}

const Q_HINGLISH =
  "Hello! Aapki property enquiry mili. Budget, location aur kab tak chahiye — thoda bata denge?";
const Q_EN =
  "Hi! Thanks for your enquiry. Could you share your budget, preferred area, and timeline?";

export const classificationFixtures: ClassificationFixture[] = [
  // ── Clear HOT: budget + specific area + urgent timeline ───────────────────
  {
    id: "hot-01-hinglish-ready",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Haan bilkul. Budget 80 lakh tak hai, Gurgaon Sector 57 mein 3BHK chahiye. Is weekend site visit ho sakta hai?" },
    ],
    expected: "HOT",
  },
  {
    id: "hot-02-en-immediate",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "Yes, looking to buy immediately. Budget is around 2 crore, prefer Bandra West. When can we meet this week?" },
    ],
    expected: "HOT",
  },
  {
    id: "hot-03-hinglish-tomorrow",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Mera budget 50L hai, Noida Extension mein flat dekhna hai. Kal aap free ho? Loan bhi pre-approved hai." },
    ],
    expected: "HOT",
  },
  {
    id: "hot-04-en-booking",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "Ready to book. Need a 2BHK in Andheri, budget 1.5cr, want to complete registration this month." },
    ],
    expected: "HOT",
  },

  // ── Clear WARM: interested but vague on budget/area/timeline ───────────────
  {
    id: "warm-01-hinglish-undecided",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Interested hoon, par budget abhi decide nahi kiya. Location bhi sochna hai. Aap options bhejo." },
    ],
    expected: "WARM",
  },
  {
    id: "warm-02-en-exploring",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "Just exploring options for now. Can you tell me more about the projects you have?" },
    ],
    expected: "WARM",
  },
  {
    id: "warm-03-hinglish-later-shift",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Haan property chahiye lekin 5-6 mahine baad shift karna hai. Abhi sirf idea le raha hoon prices ka." },
    ],
    expected: "WARM",
    note: "Interest is real but timeline is far and budget unstated → warm.",
  },
  {
    id: "warm-04-en-questions-only",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "What's the price range and where exactly is it located? Depends on what you have." },
    ],
    expected: "WARM",
    note: "Engaged and asking, but no budget/area/timeline committed.",
  },
  {
    id: "warm-05-hinglish-budget-only",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Budget around 40-45 lakh hoga. Area abhi fix nahi, aur jaldi nahi hai." },
    ],
    expected: "WARM",
    note: "Only one of three signals (budget); no area, no urgency.",
  },

  // ── Clear COLD: no intent / wrong number / browsing / nonsense ────────────
  {
    id: "cold-01-en-not-interested",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "Not interested. Please remove my number from your list." },
    ],
    expected: "COLD",
  },
  {
    id: "cold-02-hinglish-wrong-number",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Galat number hai bhai, maine koi property enquiry nahi ki." },
    ],
    expected: "COLD",
  },
  {
    id: "cold-03-hinglish-just-looking",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Kuch nahi bas timepass dekh raha tha. Koi plan nahi hai khareedne ka." },
    ],
    expected: "COLD",
  },
  {
    id: "warm-06-no-budget-maybe-nextyear",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "No budget right now, just checking. Maybe next year or so." },
    ],
    expected: "WARM",
    note: "In a 3-9 month buying market, a 'maybe next year' enquiry is a long-nurture lead with intent to transact, not idle curiosity → WARM.",
  },
  {
    id: "cold-05-nonsense",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "asdf 12345 lol ok" },
    ],
    expected: "COLD",
    note: "Nonsense / non-answer.",
  },
  {
    id: "cold-06-en-ghost-after-price",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "k" },
    ],
    expected: "COLD",
    note: "One-character disengaged reply.",
  },

  // ── CROSS-VERTICAL: prove the same classifier works for ANY business ───────
  {
    id: "saas-hot-b2b-demo",
    language: "EN",
    business: { description: "B2B cloud accounting software for small firms" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Thanks for your interest. What does your team need, and what's your timeline?" },
      { direction: "INBOUND",  body: "We're a 40-person CA firm and need to switch this month. Can we do a demo tomorrow? What's your enterprise pricing?" },
    ],
    expected: "HOT",
    note: "Non-real-estate (SaaS): confirmed need + immediate timeline + demo request.",
  },
  {
    id: "coaching-warm-ielts-later",
    language: "HINGLISH",
    business: { description: "IELTS and study-abroad coaching classes" },
    transcript: [
      { direction: "OUTBOUND", body: "Hello! Aapki enquiry mili. Aap kya prepare karna chahte hain aur kab tak?" },
      { direction: "INBOUND",  body: "IELTS dena hai but 4-5 months baad. Abhi batches aur fees jaanna chahta hoon." },
    ],
    expected: "WARM",
    note: "Non-real-estate (education): genuine intent, far timeline + substantive question → WARM.",
  },
  {
    id: "solar-cold-already-have",
    language: "EN",
    business: { description: "rooftop solar installation for homes" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Thanks for your enquiry about solar. How can we help?" },
      { direction: "INBOUND",  body: "Stop messaging me. I already have solar installed and didn't ask for this." },
    ],
    expected: "COLD",
    note: "Non-real-estate (solar): out-of-market + unsolicited → COLD.",
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // BOUNDARY SET — deliberately hard cases.
  //
  // The 18 fixtures above scored 100%, which means they were not discriminating:
  // they were written with the same mental model as the prompt. These are the
  // cases neither author would have reached for. They cluster on the HOT/WARM
  // line because that line decides whether the owner's phone buzzes — a missed
  // HOT costs a sale, a false HOT trains the owner to ignore alerts.
  //
  // A score below 100% HERE is the point. Inspect each miss and decide whether
  // the model is wrong or the label is debatable.
  // ═══════════════════════════════════════════════════════════════════════════

  // ── HOT/WARM line: asking for a next step (HOT) vs asking for info (WARM) ──
  {
    id: "b-hot-visit-request-no-budget",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Site visit kab kar sakte hain?" },
    ],
    expected: "HOT",
    note: "No budget/area given, but requesting a visit IS the immediate next step → HOT per definition.",
  },
  {
    id: "b-hot-call-me-tomorrow",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Kal subah call kar lena, detail mein baat karte hain." },
    ],
    expected: "HOT",
    note: "Requesting a scheduled call = immediate next step.",
  },
  {
    id: "b-warm-send-details-agreement",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Haan bhejo details." },
    ],
    expected: "WARM",
    note: "BORDERLINE. Agreement + info request, but no budget, no timeline, no next step committed.",
  },
  {
    id: "b-warm-price-only-question",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Kitna hai?" },
    ],
    expected: "WARM",
    note: "Two words, but a substantive price question shows real intent → WARM, not COLD.",
  },
  {
    id: "b-hot-negotiating-price",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "85 lakh bola tha aapne. 78 mein ho jayega? Final karna hai is hafte." },
    ],
    expected: "HOT",
    note: "Negotiating on price with a stated deadline is one of the strongest buying signals there is.",
  },
  {
    id: "b-warm-waiting-on-loan",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Lena to hai, par pehle home loan approve hona hai. Uske baad hi aage badhunga." },
    ],
    expected: "WARM",
    note: "BORDERLINE. Real intent, but blocked on an external event → not near-term actionable.",
  },
  {
    id: "b-hot-urgent-no-detail",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Urgent chahiye bhai, is mahine shift karna hai. Jo available hai turant batao." },
    ],
    expected: "HOT",
    note: "Explicit urgency + stated deadline, even with no budget figure.",
  },
  {
    id: "b-warm-emi-options",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "EMI ka option hai? Monthly kitna aayega approx?" },
    ],
    expected: "WARM",
    note: "Affordability question = genuine intent, but no commitment or timeline yet.",
  },
  {
    id: "b-hot-ready-to-pay-token",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "If the paperwork is clean I can pay the token amount this week. Can you share the documents?" },
    ],
    expected: "HOT",
    note: "Conditional but the condition is procedural, and payment is offered within the week.",
  },
  {
    id: "b-warm-comparing-competitor",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "I'm also looking at two other builders in the same area. What makes yours different?" },
    ],
    expected: "WARM",
    note: "In an active comparison = real intent, but still evaluating → not yet near-term action.",
  },

  // ── Short, low-information replies that are easy to over- or under-score ───
  {
    id: "b-warm-single-haan",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Haan" },
    ],
    expected: "WARM",
    note:
      "THE MOST AMBIGUOUS CASE IN THIS FILE — history kept deliberately. Labelled WARM, " +
      "briefly changed to COLD on the argument that it carries no more information than " +
      "the 'k' in cold-06, then restored. The distinction is real: 'Haan' is an AFFIRMATIVE " +
      "answer to our question (yes, I'll engage), whereas 'k' and 👍 are dismissive " +
      "acknowledgements that end a thread. Treat any future disagreement here as a genuine " +
      "judgement call, not an obvious defect.",
  },
  {
    id: "b-cold-emoji-only",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "👍" },
    ],
    expected: "COLD",
    note: "Acknowledgement with zero information or intent expressed.",
  },
  {
    id: "b-warm-caps-typos",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "PRICE LIST BHEJO AUR LOCATON KA DETAIL BHI CHAIYE" },
    ],
    expected: "WARM",
    note: "All-caps and misspelled, but a real substantive request. Must judge meaning, not spelling.",
  },
  {
    id: "b-warm-devanagari",
    language: "HI",
    transcript: [
      { direction: "OUTBOUND", body: "नमस्ते! आपकी पूछताछ मिली। बजट, इलाका और कब तक चाहिए — बता दीजिए?" },
      { direction: "INBOUND",  body: "मुझे तीन कमरे का फ्लैट चाहिए, लेकिन अभी दाम पता करना है। जल्दी नहीं है।" },
    ],
    expected: "WARM",
    note: "Pure Devanagari: clear requirement, explicitly not urgent.",
  },
  {
    id: "b-hot-devanagari-urgent",
    language: "HI",
    transcript: [
      { direction: "OUTBOUND", body: "नमस्ते! आपकी पूछताछ मिली। बजट, इलाका और कब तक चाहिए — बता दीजिए?" },
      { direction: "INBOUND",  body: "बजट 60 लाख है, नोएडा में चाहिए। इस शनिवार को देख सकते हैं क्या?" },
    ],
    expected: "HOT",
    note: "Devanagari HOT: budget + area + specific visit day.",
  },

  // ── Third party, wrong intent, and other traps ────────────────────────────
  {
    id: "b-warm-buying-for-brother",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Mere bhai ke liye dekh raha hoon. Budget 60 lakh, Pune mein. Woh next month India aayega." },
    ],
    expected: "WARM",
    note: "Third-party buyer with real specifics — still a genuine lead. Decision-maker arrives next month.",
  },
  {
    id: "b-cold-job-seeker",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Sir mujhe job chahiye aapke office mein. Main sales ka kaam kar leta hoon." },
    ],
    expected: "COLD",
    note: "Job application, not a customer.",
  },
  {
    id: "b-cold-vendor-pitch",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "Hi, we provide 3D walkthrough and rendering services for builders. Would you like a quote?" },
    ],
    expected: "COLD",
    note: "Inbound vendor selling TO the business — the reverse of a lead.",
  },
  {
    id: "b-cold-market-research",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "I'm doing a college project on Indian real estate. Can you share your sales figures?" },
    ],
    expected: "COLD",
    note: "Research request, no intent to transact.",
  },
  {
    id: "b-cold-already-bought",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Bhai maine last month hi doosri jagah book kar liya. Ab zarurat nahi." },
    ],
    expected: "COLD",
    note: "Out of market — already transacted elsewhere.",
  },
  {
    id: "b-cold-complaint-not-enquiry",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Aap log baar baar message kar rahe ho. Band karo ye sab." },
    ],
    expected: "COLD",
    note: "Annoyance/opt-out sentiment, not an enquiry.",
  },

  // ── Multi-turn: the score must reflect the WHOLE thread, not the last line ─
  {
    id: "b-hot-multiturn-warms-up",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Abhi sirf dekh raha hoon." },
      { direction: "OUTBOUND", body: "Bilkul! Aap kis area mein dhoondh rahe hain?" },
      { direction: "INBOUND",  body: "Whitefield. Actually meri wife ko pasand aa gaya jo aapne bheja. 90 lakh tak ja sakte hain." },
      { direction: "OUTBOUND", body: "Great! Kab dekhna chahenge?" },
      { direction: "INBOUND",  body: "Is Sunday subah 11 baje aa jaate hain." },
    ],
    expected: "HOT",
    note: "Opened cold, ended with budget + a specific visit slot. Must not be judged on the first reply.",
  },
  {
    id: "b-cold-multiturn-cools-down",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "Haan 3BHK chahiye, budget 70 lakh." },
      { direction: "OUTBOUND", body: "Perfect! Kaunse area mein dekh rahe hain?" },
      { direction: "INBOUND",  body: "Actually abhi maine plan cancel kar diya. Company transfer ho gaya Dubai. Sorry." },
    ],
    expected: "COLD",
    note: "Started strong, ended out-of-market. Must be judged on the final state, not the strong opening.",
  },
  {
    id: "b-warm-multiturn-stalls",
    language: "HINGLISH",
    transcript: [
      { direction: "OUTBOUND", body: Q_HINGLISH },
      { direction: "INBOUND",  body: "2BHK dekh raha hoon Thane mein." },
      { direction: "OUTBOUND", body: "Budget kitna soch rahe hain?" },
      { direction: "INBOUND",  body: "Abhi wife se discuss karna hai. Thoda time lagega." },
    ],
    expected: "WARM",
    note: "Concrete requirement, decision pending internally — real but not near-term.",
  },
  {
    id: "b-hot-multiturn-multi-question",
    language: "EN",
    transcript: [
      { direction: "OUTBOUND", body: Q_EN },
      { direction: "INBOUND",  body: "What's the price, do you offer EMI, and where is the site office? I want to visit Saturday." },
    ],
    expected: "HOT",
    note: "Three questions plus a stated visit day — tests whether volume of questions masks the buying signal.",
  },

  // ── Cross-vertical boundary cases ─────────────────────────────────────────
  {
    id: "b-clinic-hot-appointment",
    language: "HINGLISH",
    business: { description: "dental clinic offering implants, braces and root canal" },
    transcript: [
      { direction: "OUTBOUND", body: "Namaste! Aapki enquiry mili. Kya problem hai aur kab aana chahenge?" },
      { direction: "INBOUND",  body: "Daant mein bahut dard hai, aaj hi dikhana hai. Evening mein aa sakta hoon?" },
    ],
    expected: "HOT",
    note: "Clinic: acute need + same-day appointment request.",
  },
  {
    id: "b-clinic-warm-price-check",
    language: "HINGLISH",
    business: { description: "dental clinic offering implants, braces and root canal" },
    transcript: [
      { direction: "OUTBOUND", body: "Namaste! Aapki enquiry mili. Kya problem hai aur kab aana chahenge?" },
      { direction: "INBOUND",  body: "Braces ka kitna kharcha aata hai? Bachche ke liye poochh rahi hoon, agle saal karwana hai." },
    ],
    expected: "WARM",
    note: "Clinic: genuine intent, far timeline, price question.",
  },
  {
    id: "b-gym-hot-join-today",
    language: "HINGLISH",
    business: { description: "fitness gym with personal training and group classes" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Aapki enquiry mili. Aap kya goal rakhte hain aur kab start karna chahenge?" },
      { direction: "INBOUND",  body: "Aaj hi join karna hai. Annual membership ka rate kya hai? Shaam ko aa jaata hoon." },
    ],
    expected: "HOT",
    note: "Gym: same-day join intent + visit.",
  },
  {
    id: "b-gym-cold-trial-only",
    language: "HINGLISH",
    business: { description: "fitness gym with personal training and group classes" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Aapki enquiry mili. Aap kya goal rakhte hain aur kab start karna chahenge?" },
      { direction: "INBOUND",  body: "Free trial kitne din ka hai? Bas wahi karna hai, join nahi karunga." },
    ],
    expected: "COLD",
    note: "Explicitly refuses to become a customer.",
  },
  {
    id: "b-solar-hot-quote-request",
    language: "EN",
    business: { description: "rooftop solar installation for homes" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Thanks for your enquiry about solar. How can we help?" },
      { direction: "INBOUND",  body: "My bill is 6000/month, roof is about 800 sq ft. Please send a quote — I want to install before the monsoon." },
    ],
    expected: "HOT",
    note: "Solar: requirement quantified + quote requested + deadline.",
  },
  {
    id: "b-solar-warm-subsidy-question",
    language: "HINGLISH",
    business: { description: "rooftop solar installation for homes" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Aapki solar enquiry mili. Kaise help kar sakte hain?" },
      { direction: "INBOUND",  body: "Government subsidy milti hai kya? Aur kitne saal mein paisa wapas aa jaata hai?" },
    ],
    expected: "WARM",
    note: "Substantive ROI/subsidy questions = real interest, no commitment yet.",
  },
  {
    id: "b-interior-hot-possession",
    language: "HINGLISH",
    business: { description: "modular kitchen and full home interior design" },
    transcript: [
      { direction: "OUTBOUND", body: "Namaste! Aapki interior enquiry mili. Kya karwana hai aur kab tak?" },
      { direction: "INBOUND",  body: "Flat ka possession agle mahine mil raha hai, 3BHK ka full interior karwana hai. Budget 8 lakh. Designer bhej sakte ho?" },
    ],
    expected: "HOT",
    note: "Interiors: budget + scope + hard deadline + asking for a site visit.",
  },
  {
    id: "b-insurance-warm-comparison",
    language: "EN",
    business: { description: "term life and health insurance advisory" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Thanks for your enquiry. What cover are you looking for?" },
      { direction: "INBOUND",  body: "Looking at 1 crore term cover. Comparing a few providers before deciding. What's your premium for a 32-year-old non-smoker?" },
    ],
    expected: "WARM",
    note: "Specific requirement but explicitly still comparing.",
  },
  {
    id: "b-car-hot-testdrive",
    language: "HINGLISH",
    business: { description: "used car dealership" },
    transcript: [
      { direction: "OUTBOUND", body: "Hello! Aapki car enquiry mili. Kaunsi gaadi dekh rahe hain?" },
      { direction: "INBOUND",  body: "Creta 2021 model dekhni hai. Test drive kal ho sakti hai? Cash payment karunga." },
    ],
    expected: "HOT",
    note: "Specific model + test drive tomorrow + payment method stated.",
  },
  {
    id: "b-venue-warm-next-year",
    language: "HINGLISH",
    business: { description: "banquet hall and wedding venue bookings" },
    transcript: [
      { direction: "OUTBOUND", body: "Namaste! Aapki enquiry mili. Kis date aur kitne guests ke liye?" },
      { direction: "INBOUND",  body: "Shaadi agle saal November mein hai. Abhi sirf rates aur availability jaan rahe hain." },
    ],
    expected: "WARM",
    note: "Long timeline is normal for venues — intent is real. Distant timeline alone never makes a lead cold.",
  },
  {
    id: "b-legal-hot-urgent",
    language: "EN",
    business: { description: "property legal services — title checks and registration" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Thanks for reaching out. What do you need help with?" },
      { direction: "INBOUND",  body: "Registration is scheduled for Thursday and I need the title verified before that. Are you available?" },
    ],
    expected: "HOT",
    note: "Hard external deadline three days out.",
  },
  {
    id: "b-coaching-cold-fee-shock",
    language: "HINGLISH",
    business: { description: "IELTS and study-abroad coaching classes" },
    transcript: [
      { direction: "OUTBOUND", body: "Hello! Aapki enquiry mili. Aap kya prepare karna chahte hain?" },
      { direction: "INBOUND",  body: "Fees suni to bahut zyada hai. Itna afford nahi kar sakta, rehne do." },
    ],
    expected: "COLD",
    note: "Explicitly priced out and withdrawing.",
  },
  {
    id: "b-saas-warm-evaluating",
    language: "EN",
    business: { description: "B2B cloud accounting software for small firms" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Thanks for your interest. What does your team need?" },
      { direction: "INBOUND",  body: "We're evaluating options for next financial year. Do you support GST filing and multi-branch?" },
    ],
    expected: "WARM",
    note: "Feature-fit questions, budget cycle months out.",
  },
  {
    id: "b-saas-cold-free-only",
    language: "EN",
    business: { description: "B2B cloud accounting software for small firms" },
    transcript: [
      { direction: "OUTBOUND", body: "Hi! Thanks for your interest. What does your team need?" },
      { direction: "INBOUND",  body: "Is there a permanently free plan? I'm not going to pay for accounting software." },
    ],
    expected: "COLD",
    note: "Explicitly refuses to pay — no intent to become a customer.",
  },

  // ── Service area — found in live testing ──────────────────────────────────
  // The AI qualified a Kolkata lead fully (size, budget, layout) and only THEN
  // said it could not serve them. That wastes the customer's time and, if the
  // lead had been scored HOT, would have burned an owner alert on someone who
  // could never be closed.
  {
    id: "b-cold-outside-service-area",
    language: "HINGLISH",
    business: {
      description: "Hum Pune mein modular kitchen design aur install karte hain. ₹1.5L se ₹6L tak.",
      qualifyingTopics: ["kitchen ka size", "budget", "Pune mein kaunsa area"],
    },
    transcript: [
      { direction: "OUTBOUND", body: "Namaste! Aapki enquiry mili. Kitchen ka size aur budget bata dijiye?" },
      { direction: "INBOUND",  body: "U-shape chahiye, budget 3-4 lakh. Par main Kolkata mein rehta hoon, Barabazar." },
    ],
    expected: "COLD",
    note: "Keen buyer with budget AND requirement, but in a city this business does not serve.",
  },
  {
    id: "b-warm-inside-service-area",
    language: "HINGLISH",
    business: {
      description: "Hum Pune mein modular kitchen design aur install karte hain. ₹1.5L se ₹6L tak.",
      qualifyingTopics: ["kitchen ka size", "budget", "Pune mein kaunsa area"],
    },
    transcript: [
      { direction: "OUTBOUND", body: "Namaste! Aapki enquiry mili. Kitchen ka size aur budget bata dijiye?" },
      { direction: "INBOUND",  body: "U-shape chahiye, budget 3-4 lakh. Main Kothrud, Pune mein hoon." },
    ],
    expected: "WARM",
    note: "The SAME lead inside the area — the guard must not make every location mention cold.",
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// 2. ROUTING  (routeLead → which rep)
// ─────────────────────────────────────────────────────────────────────────────
// The runner seeds ONE temporary org in your DB with these three reps (created
// in THIS order — order matters for round-robin tie-breaks), applies the rules
// below per strategy, runs the REAL routeLead, then deletes everything it created.
//
// Reps are referenced by label; the runner maps label → the seeded user id.
// Round-robin with no prior assignments deterministically picks the FIRST rep.

export const REPS = ["Rahul", "Priya", "Amit"] as const;
export type RepLabel = (typeof REPS)[number];

// BY_AREA: matched against pincode/city in the lead payload (substring, lowercased)
export const AREA_RULES: { match: string; rep: RepLabel }[] = [
  { match: "110001",  rep: "Rahul" },
  { match: "gurgaon", rep: "Priya" },
  { match: "mumbai",  rep: "Amit"  },
];

// BY_LEAD_TYPE: matched against message/enquiry/notes text (substring, lowercased)
export const TYPE_RULES: { keyword: string; rep: RepLabel }[] = [
  { keyword: "villa",     rep: "Rahul" },
  { keyword: "apartment", rep: "Priya" },
  { keyword: "office",    rep: "Amit"  },
];

export interface RoutingFixture {
  id:          string;
  strategy:    "ROUND_ROBIN" | "BY_AREA" | "BY_LEAD_TYPE";
  rawPayload:  Record<string, unknown>;
  expectedRep: RepLabel;
  note?:       string;
}

export const routingFixtures: RoutingFixture[] = [
  // ── BY_AREA ───────────────────────────────────────────────────────────────
  { id: "area-01-pincode-110001", strategy: "BY_AREA", rawPayload: { pincode: "110001", message: "need a flat" }, expectedRep: "Rahul" },
  { id: "area-02-city-gurgaon",   strategy: "BY_AREA", rawPayload: { city: "Gurgaon", message: "3bhk" },          expectedRep: "Priya" },
  { id: "area-03-loc-mumbai",     strategy: "BY_AREA", rawPayload: { location: "Mumbai Andheri" },                expectedRep: "Amit"  },
  { id: "area-04-pincode-substr", strategy: "BY_AREA", rawPayload: { zip_code: "110001-extra" },                 expectedRep: "Rahul", note: "substring match on pincode" },
  { id: "area-05-nomatch-pune",   strategy: "BY_AREA", rawPayload: { city: "Pune" },                             expectedRep: "Rahul", note: "no rule matches → falls back to round-robin → first rep" },

  // ── BY_LEAD_TYPE ─────────────────────────────────────────────────────────
  { id: "type-01-villa",     strategy: "BY_LEAD_TYPE", rawPayload: { message: "Looking for a villa in DLF" },     expectedRep: "Rahul" },
  { id: "type-02-apartment", strategy: "BY_LEAD_TYPE", rawPayload: { enquiry: "2BHK apartment under 60L" },       expectedRep: "Priya" },
  { id: "type-03-office",    strategy: "BY_LEAD_TYPE", rawPayload: { requirement: "commercial office space" },    expectedRep: "Amit"  },
  { id: "type-04-nomatch",   strategy: "BY_LEAD_TYPE", rawPayload: { message: "want a plot of land" },            expectedRep: "Rahul", note: "no keyword → round-robin fallback → first rep" },

  // ── ROUND_ROBIN (no prior assignments → first-created rep) ────────────────
  { id: "rr-01", strategy: "ROUND_ROBIN", rawPayload: { message: "any" },             expectedRep: "Rahul" },
  { id: "rr-02", strategy: "ROUND_ROBIN", rawPayload: { city: "Gurgaon", x: 1 },      expectedRep: "Rahul", note: "round-robin ignores area/type rules" },
  { id: "rr-03", strategy: "ROUND_ROBIN", rawPayload: { message: "villa in mumbai" }, expectedRep: "Rahul" },
];

// ─────────────────────────────────────────────────────────────────────────────
// 3. REACHABILITY  (checkReachability → VALID | SUSPECT | UNKNOWN)
// ─────────────────────────────────────────────────────────────────────────────
// Pure function, no external calls. The "positive" class for precision/recall is
// SUSPECT (i.e. catching fake numbers / disposable emails).

export type Reach = "VALID" | "SUSPECT" | "UNKNOWN";

export interface ReachabilityFixture {
  id:       string;
  phone?:   string | null;
  email?:   string | null;
  expected: Reach;
  note?:    string;
}

export const reachabilityFixtures: ReachabilityFixture[] = [
  // ── VALID phones ──────────────────────────────────────────────────────────
  { id: "ph-valid-01", phone: "+91 98765 12345",            expected: "VALID" },
  { id: "ph-valid-02", phone: "7012345678",                 expected: "VALID" },
  { id: "ph-valid-03", phone: "0091 7012398765",            expected: "VALID", note: "0091 country prefix stripped" },
  { id: "ph-valid-04", phone: "08035551237",                expected: "VALID", note: "leading 0 stripped → 8035551237" },

  // ── SUSPECT phones ────────────────────────────────────────────────────────
  { id: "ph-fake-allsame",     phone: "9999999999",         expected: "SUSPECT", note: "all identical digits" },
  { id: "ph-fake-sequential",  phone: "9876543210",         expected: "SUSPECT", note: "listed sequential pattern" },
  { id: "ph-fake-2block",      phone: "9898989898",         expected: "SUSPECT", note: "repeating 2-digit block" },
  { id: "ph-fake-not69",       phone: "5551234567",         expected: "SUSPECT", note: "doesn't start 6-9" },
  { id: "ph-fake-startwith1",  phone: "1234512345",         expected: "SUSPECT", note: "starts with 1 (not a mobile)" },
  { id: "ph-fake-tooshort",    phone: "98765",              expected: "SUSPECT", note: "cannot normalise to 10 digits" },

  // ── Emails ────────────────────────────────────────────────────────────────
  { id: "em-valid-01",   email: "arjun.mehta@gmail.com",    expected: "VALID" },
  { id: "em-valid-02",   email: "buyer@company.co.in",      expected: "VALID" },
  { id: "em-disp-01",    email: "test@mailinator.com",      expected: "SUSPECT", note: "disposable domain" },
  { id: "em-disp-02",    email: "x@10minutemail.com",       expected: "SUSPECT", note: "disposable domain" },
  { id: "em-bad-syntax", email: "notanemail",               expected: "SUSPECT", note: "invalid email syntax" },

  // ── Combined ─────────────────────────────────────────────────────────────
  { id: "combo-validphone-dispemail", phone: "9811122233", email: "z@yopmail.com",     expected: "SUSPECT", note: "phone ok but disposable email" },
  { id: "combo-validphone-validemail",phone: "9811122244", email: "real@outlook.com",  expected: "VALID"   },

  // ── UNKNOWN ──────────────────────────────────────────────────────────────
  { id: "none-01", phone: null, email: null,                expected: "UNKNOWN", note: "no contact method" },

  // ── ADVERSARIAL: known blind spots (a human confidently flags these; the
  //    pattern/list heuristic cannot. These are EXPECTED to FAIL and exist to
  //    measure recall on inputs the heuristic provably can't catch. Delete or
  //    relabel them if you only want to score the heuristic's stated scope.) ──
  { id: "adv-ph-zeros-9", phone: "9000000000",              expected: "SUSPECT", note: "ADVERSARIAL: 9 + nine zeros placeholder — passes every regex → heuristic says VALID (recall miss)" },
  { id: "adv-ph-zeros-7", phone: "7000000000",              expected: "SUSPECT", note: "ADVERSARIAL: 7 + nine zeros placeholder — heuristic limitation" },
  { id: "adv-em-disp-net", email: "x@mailinator.net",       expected: "SUSPECT", note: "ADVERSARIAL: disposable domain variant not in DISPOSABLE_DOMAINS (only .com listed)" },
  { id: "adv-em-disp-io",  email: "y@temp-mail.io",         expected: "SUSPECT", note: "ADVERSARIAL: disposable variant not in the static list" },
];

// ─────────────────────────────────────────────────────────────────────────────
// 4. ROUTING DISTRIBUTION  (round-robin load-balancing under real assignments)
// ─────────────────────────────────────────────────────────────────────────────
// Unlike the per-fixture routing cases above (which test a single decision), these
// drive routeLead REPEATEDLY while persisting each assignment as a real Lead row,
// so the round-robin "fewest leads in last 30 days" logic is genuinely exercised.

export const distributionTest = {
  // Route this many leads under ROUND_ROBIN, persisting each assignment, and
  // expect an even spread across the REPS roster.
  totalLeads:     9,
  expectedPerRep: 3, // 9 leads / 3 reps → 3 each; harness also accepts max-min ≤ 1
};

export const leastLoadedTest = {
  // Pre-assign some leads to one rep, then the next lead must NOT go to them.
  preAssignTo:    "Rahul" as RepLabel,
  preAssignCount: 2,
  expectedNext:   "Priya" as RepLabel, // first zero-count rep by creation order
};

/**
 * Builds the classification prompt.
 * Kept separate from classifier.ts so prompt wording is easy to edit without
 * touching parsing/retry logic.
 *
 * Vertical-agnostic: the business context is injected from the org's
 * BusinessProfile, so the same HOT/WARM/COLD logic works for any kind of business.
 *
 * Output contract (strict JSON from Claude):
 *   { "class": "hot" | "warm" | "cold", "reason": "<one sentence>" }
 */
import type { OrgLanguage } from "@prisma/client";
import { getStyleInstruction } from "@/ai/language";
import { resolveBusinessKnowledge, type BusinessKnowledge } from "@/core/org/businessProfile";
import { buildKnowledgeSection } from "@/ai/prompts/businessKnowledge";

// EDITABLE — change the class definitions here.
// The WARM/COLD dividing line is INTENT TO BECOME A CUSTOMER (at any timeline),
// NOT how soon. Many buyers transact months out, so a far-timeline but genuinely
// interested lead is a real prospect to nurture (WARM), not noise (COLD).
const CLASS_DEFINITIONS = `\
Classify by the lead's INTENT TO BECOME A CUSTOMER (buy, sign up, or transact) — at ANY
timeline, NOT by how soon.

hot  = clear, near-term intent. ANY ONE of the following is enough on its own:
       • asking to schedule anything — a call, demo, site visit, test drive, appointment
         or callback ("kal call kar lena", "site visit kab?"). A request to SCHEDULE is
         itself the next step; it does NOT also need a budget or requirement stated.
       • explicit urgency or a hard deadline ("aaj hi", "is hafte", "before the monsoon").
       • a strong commercial signal: negotiating price, asking for documents/paperwork,
         or offering to pay/book.
       • budget or requirement confirmed AND asking to move forward.
       Do NOT mark a lead hot merely for being interested or asking questions.
warm = genuine interest in becoming a customer, but no near-term action yet. This INCLUDES
       longer timelines ("in a few months", "planning for next quarter/year", "shifting
       later"), leads blocked on an external event ("once my loan is approved"), leads
       still comparing providers, and leads actively asking substantive questions (price,
       features, availability, options) that show real intent even with no stated urgency.
       "Tell me more" about a concrete need is WARM, not cold. A distant timeline alone
       NEVER makes a lead cold.
cold = no genuine intent to buy, OR intent this business cannot serve. Mark cold only on
       POSITIVE evidence: explicit refusal or withdrawal, out of market (already bought /
       already has it), OUTSIDE THE SERVICE AREA OR ELIGIBILITY stated above (a keen buyer
       in a city this business does not cover is still cold — alerting the owner to a lead
       they cannot serve wastes the one interruption they trust), wrong contact, someone
       selling TO us, a job seeker, research with no intent to transact, spam, nonsense, or
       a contentless acknowledgement.

HOW TO JUDGE — these override any instinct to the contrary:
- Message LENGTH IS NOT A SIGNAL. A two-word reply can be a serious buyer and a long
  message can be noise. Judge the MEANING, never the effort or the word count.
- A question about price, cost, availability, or options is ALWAYS at least warm, however
  short. "Kitna hai?" / "How much?" is a buying question, not browsing. In India this is
  the single most common way a real customer opens.
- Absence of detail is NOT evidence of absent intent. Missing budget, area or timeline
  makes a lead warm, never cold — cold requires positive evidence from the list above.
- Bad spelling, ALL CAPS, Hinglish, Devanagari or mixed script mean nothing. Read intent.
- Judge the WHOLE conversation's FINAL state. A thread that opens "just looking" and ends
  with a booked visit is hot; one that opens strong and ends "I've cancelled my plans" is cold.

EXAMPLES (reply → class):
  "Kitna hai?"                                  -> warm  (short, but a real price question)
  "EMI ka option hai?"                          -> warm  (affordability question, no commitment)
  "Haan bhejo details"                          -> warm  (engaged, nothing committed yet)
  "5-6 mahine baad shift karna hai"             -> warm  (real intent, far timeline)
  "Loan approve hone ke baad aage badhunga"     -> warm  (blocked on an external event)
  "Also comparing two other builders"           -> warm  (real intent, still evaluating)
  "Kal subah call kar lena"                     -> hot   (asking to schedule = next step)
  "Site visit kab kar sakte hain?"              -> hot   (asking for a visit)
  "78 mein ho jayega? Is hafte final karna hai" -> hot   (negotiating + deadline)
  "Aaj hi join karna hai"                       -> hot   (explicit same-day urgency)
  "k"  /  "👍"                                   -> cold  (acknowledgement, zero content)
  "Galat number hai"                            -> cold  (wrong contact)
  "Free trial hi karna hai, join nahi karunga"  -> cold  (refuses to become a customer)
  "Maine last month doosri jagah book kar liya" -> cold  (out of market)
  "Bahut interested hoon, par main Kolkata mein" -> cold  (outside the stated service area)`;

export function buildClassifySystemPrompt(
  language: OrgLanguage,
  knowledge: BusinessKnowledge = resolveBusinessKnowledge(null, []),
): string {
  const aboutBusiness = knowledge.description
    ? `You classify inbound sales leads for ${knowledge.name}, which offers: ${knowledge.description}.`
    : `You classify inbound sales leads for ${knowledge.name}.`;

  const knowledgeSection = buildKnowledgeSection(knowledge);

  return `${aboutBusiness}

${getStyleInstruction(language)}

${CLASS_DEFINITIONS}${knowledgeSection}

Output ONLY valid JSON — no markdown, no preamble:
{"class":"hot"|"warm"|"cold","reason":"<one concise sentence>"}`;
}

export function buildClassifyUserContent(messages: { direction: string; body: string }[]): string {
  const transcript = messages
    .map((m) => `[${m.direction}] ${m.body}`)
    .join("\n");
  return `Conversation:\n${transcript}\n\nClassify this lead.`;
}

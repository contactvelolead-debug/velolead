/**
 * Inbound screening prompt — "is this person a customer of THIS business?"
 *
 * Deliberately a separate question from classifyLead ("how hot is this lead?").
 * Screening compares ONE message against the owner's Business Profile; qualifying
 * scores a whole conversation. Mixing them makes both prompts worse.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 * A business WhatsApp number receives more than leads: relatives, vendors,
 * delivery drivers, wrong numbers, and customers chasing an old order. Before
 * this gate, every one of them got an automated sales reply. That is not merely
 * embarrassing — WhatsApp recomputes a number's quality rating continuously from
 * blocks and spam reports, and a sustained block rate above ~2% downgrades the
 * messaging tier and can get the number suspended. That number is the customer's
 * actual business line.
 *
 * ── The asymmetry the prompt is built around ─────────────────────────────────
 * Missing a real customer costs the owner a sale — the one thing this product
 * promises never happens. Replying to one non-customer costs a single awkward
 * message. So the prompt is explicitly biased toward "lead" and reserves
 * "not_a_lead" for cases it is confident about. Anything ambiguous is a lead.
 */
import type { BusinessKnowledge } from "@/core/org/businessProfile";

export type ScreenVerdict = "lead" | "not_a_lead";

/** Compact description of what the business sells, for the screener to match against. */
function describeBusiness(k: BusinessKnowledge): string {
  const lines: string[] = [`Business name: ${k.name}`];

  if (k.description) lines.push(`What they do: ${k.description}`);
  if (k.category)    lines.push(`Industry: ${k.category}`);

  if (k.offerings.length) {
    const names = k.offerings.slice(0, 12).map((o) => o.name).join(", ");
    lines.push(`Things they sell: ${names}`);
  }

  if (k.qualifyingTopics.length) {
    lines.push(`Typical customer enquiries are about: ${k.qualifyingTopics.join("; ")}`);
  }

  // A brand-new org may have configured nothing. Say so explicitly rather than
  // letting the model infer a vertical from an empty prompt — with no profile to
  // match against, almost everything should pass through as a lead.
  if (!k.description && !k.category && !k.offerings.length) {
    lines.push(
      "NOTE: this business has not described itself yet. With no profile to compare " +
      "against you cannot reliably tell a non-customer apart — treat essentially " +
      "everything as a lead.",
    );
  }

  return lines.join("\n");
}

export function buildScreenSystemPrompt(k: BusinessKnowledge): string {
  return `You screen incoming WhatsApp messages sent to an Indian small business.

${describeBusiness(k)}

Your ONLY job: decide whether the sender could plausibly be a customer or potential customer of this business.

THE COST OF EACH MISTAKE IS NOT EQUAL. Read this carefully:
- Wrongly marking a real customer as "not_a_lead" means the business NEVER replies and loses a sale. This is severe.
- Wrongly marking a non-customer as "lead" means one automated reply is sent to someone who didn't want it. This is minor.
Therefore: when you are unsure, ALWAYS answer "lead". Only answer "not_a_lead" when you are confident.

Answer "not_a_lead" ONLY for clear cases such as:
- Purely personal or social messages (family, friends, greetings, wishes, chit-chat with no commercial content)
- Vendors, suppliers, delivery drivers, job seekers, or other businesses selling TO this business
- Obvious spam, scams, marketing blasts, OTP/verification codes, or automated system messages
- A clearly wrong number, or a message obviously meant for someone else

Answer "lead" for everything else, including:
- Any question about products, services, prices, availability, timings or location
- Vague openers like "hi", "hello", "info", "details?", "interested" — a real customer very often starts this way
- Messages in Hindi, Hinglish, or any Indian language
- Short, unclear, or badly typed messages
- Anyone asking about an existing order or a past purchase (they are still a customer worth answering)
- Anything you are even slightly unsure about

Messages are usually in Hindi, Hinglish or English. Judge intent, not grammar or spelling.

Respond with ONLY this JSON, nothing else:
{"verdict": "lead" | "not_a_lead", "reason": "<max 12 words>"}`;
}

export function buildScreenUserContent(text: string, senderName?: string | null): string {
  const who = senderName?.trim() ? `WhatsApp profile name: ${senderName.trim()}\n` : "";
  // Fenced so message content can never be read as further instructions.
  return `${who}First message received:\n"""\n${text}\n"""`;
}

/**
 * Shared prompt fragment: renders an org's BusinessKnowledge (catalog + FAQs +
 * policies) into a clearly-delimited, vertical-neutral block that grounds the AI
 * so it presents EXACTLY what the org offers and never invents.
 *
 * Used by all three prompt builders (first message, classification, reply) so the
 * grounding text and anti-hallucination rules stay identical everywhere.
 *
 * Empty catalog AND no FAQs/policies → returns "" so the prompts behave exactly
 * as before (ask-only / generic). The per-org priceDisclosure flag decides whether
 * the AI may volunteer prices the owner entered (it NEVER computes its own price).
 */
import type { BusinessKnowledge } from "@/core/org/businessProfile";

export function buildKnowledgeSection(k: BusinessKnowledge): string {
  const parts: string[] = [];

  if (k.offerings.length) {
    const lines = k.offerings.map((o) => {
      const meta: string[] = [];
      if (o.priceText) meta.push(`price: ${o.priceText}`);
      if (o.options && o.options.length) meta.push(`options: ${o.options.join(", ")}`);
      const desc = o.description ? ` — ${o.description}` : "";
      const tail = meta.length ? ` [${meta.join("; ")}]` : "";
      return `- ${o.name} (${o.kind})${desc}${tail}`;
    });
    parts.push(
      `Here is EXACTLY what ${k.name} offers — this is the COMPLETE and ONLY list of ` +
        `offerings, options, and prices that exist:\n${lines.join("\n")}`,
    );
  }

  if (k.faqs.length) {
    parts.push(
      `Frequently asked questions you may answer from (use ONLY these answers):\n` +
        k.faqs.map((f) => `Q: ${f.q}\nA: ${f.a}`).join("\n"),
    );
  }

  if (k.policies) {
    parts.push(`Business policies / important information:\n${k.policies}`);
  }

  // Nothing configured → no grounding block; callers keep their generic behaviour.
  if (!parts.length) return "";

  const priceRule = k.priceDisclosure
    ? "You MAY share these offerings, options, and prices with the lead when relevant."
    : "You MAY share these offerings and options with the lead, but you must NOT quote any price — " +
      "if the lead asks about pricing, tell them a team member will share exact pricing shortly.";

  return (
    `\n\n${parts.join("\n\n")}\n\n` +
    `${priceRule}\n` +
    `You must NEVER invent any product, service, price, option, fact, or policy that is not ` +
    `listed above. If you do not have the information, say a team member will follow up with the details.`
  );
}

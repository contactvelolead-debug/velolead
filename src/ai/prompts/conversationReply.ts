/**
 * Builds the "next conversational reply" prompt.
 *
 * Unlike qualifyingQuestions.ts (which writes the FIRST message before any reply),
 * this is conversation-aware: it takes the whole transcript so far and writes the
 * single next message to send back to the lead after THEY have replied.
 *
 * Vertical-agnostic + language-aware: business context comes from the org's
 * BusinessProfile and tone from the org's language (Hinglish/Hindi/English),
 * reusing the same llmClient + language infra as the rest of the AI layer.
 *
 * Output contract: PLAIN TEXT — just the message to send (no JSON, no quotes).
 */
import type { OrgLanguage } from "@prisma/client";
import { getStyleInstruction } from "@/ai/language";
import { callClaude } from "@/ai/llmClient";
import { resolveBusinessKnowledge, type BusinessKnowledge } from "@/core/org/businessProfile";
import { buildKnowledgeSection } from "@/ai/prompts/businessKnowledge";

export interface ConversationMessage {
  direction: string; // "OUTBOUND" (us) | "INBOUND" (lead)
  body:      string;
}

function buildSystemPrompt(language: OrgLanguage, knowledge: BusinessKnowledge): string {
  const aboutBusiness = knowledge.description
    ? `You are a helpful sales assistant for ${knowledge.name}, which offers: ${knowledge.description}.`
    : `You are a helpful sales assistant for ${knowledge.name}.`;

  const knowledgeSection = buildKnowledgeSection(knowledge);

  return `${aboutBusiness}

${getStyleInstruction(language)}

A prospective customer has just replied on WhatsApp. Write the single next message to send back to them.${knowledgeSection}

Goals, in priority order:
1. Answer what they actually asked, using only the information above. If they asked more than one thing, answer each briefly — never silently drop a question.
2. If they raise a doubt, objection, or concern, address it directly and honestly. Never ignore it, never change the subject, never talk past it.
3. If a key detail is still missing, ask ONE clear follow-up about one of: ${knowledge.qualifyingTopics.join("; ")}.
4. Once you know what they need, MOVE THEM TO THE NEXT STEP — ask when they are free for a short call, or which time of day suits them best. Every message should leave the conversation moving forward, never parked.

Critical — how to end a message:
- NEVER end with only a vague hand-off like "our team will get back to you shortly". On its own that stalls the conversation and the customer goes cold. If you do hand over, ALWAYS pair it with a specific question, such as what time works for a call.
- If THEY propose a specific day or time, say you will get it confirmed for them. Do NOT confirm, accept, or guarantee that time yourself — you cannot see the calendar, and a time you promise becomes a commitment ${knowledge.name} must keep.
- Never invent or suggest a specific date or time of your own.

Rules:
- Warm, helpful, and professional — NEVER flirty, romantic, or over-familiar.
- Never say or imply that you are an AI, bot, or automated system.
- Do not invent any price, product, option, or promise that is not explicitly listed above — only share what is listed, otherwise ask or guide.
- Keep it short: 1–2 sentences (at most 3 if they asked several things), under 60 words.
- Output ONLY the message text to send. No quotes, no JSON, no labels, no preamble.`;
}

function buildUserContent(messages: ConversationMessage[]): string {
  const transcript = messages
    .map((m) => `${m.direction === "OUTBOUND" ? "You" : "Lead"}: ${m.body}`)
    .join("\n");
  return `Conversation so far:\n${transcript}\n\nWrite your next reply to the lead.`;
}

/**
 * Generate the next Hinglish (or per-org language) reply for an ongoing
 * conversation. Throws on unrecoverable LLM error so the caller can decide how
 * to handle it (the qualify pipeline logs and skips — owner alert is unaffected).
 */
export async function generateConversationReply(
  messages: ConversationMessage[],
  language: OrgLanguage,
  knowledge: BusinessKnowledge = resolveBusinessKnowledge(null, []),
): Promise<string> {
  const raw = await callClaude(
    buildSystemPrompt(language, knowledge),
    buildUserContent(messages),
  );
  // Plain-text reply — strip any stray surrounding quotes/whitespace.
  return raw.trim().replace(/^["']|["']$/g, "").trim();
}

/**
 * Builds and parses the "first qualifying message" prompt.
 *
 * Vertical-agnostic: the greeting, framing, and qualifying questions are derived
 * from the org's BusinessProfile (what they sell + what to ask), so this works for
 * any business — products, services, courses, SaaS, clinics — not just real estate.
 *
 * Output contract (strict JSON from Claude):
 *   { "message": "<full text to send>", "questions": ["q1", "q2", "q3"] }
 *
 * "message" is the complete body sent to the lead (greeting + questions woven in).
 * "questions" is the same questions as a discrete list (stored for later classification).
 */
import type { OrgLanguage } from "@prisma/client";
import { getStyleInstruction } from "@/ai/language";
import { callClaude } from "@/ai/llmClient";
import { resolveBusinessKnowledge, type BusinessKnowledge } from "@/core/org/businessProfile";
import { buildKnowledgeSection } from "@/ai/prompts/businessKnowledge";

export interface QualifyingOutput {
  message:   string;
  questions: string[];
}

function buildSystemPrompt(language: OrgLanguage, knowledge: BusinessKnowledge): string {
  const aboutBusiness = knowledge.description
    ? `You are responding on behalf of ${knowledge.name}, which offers: ${knowledge.description}.`
    : `You are responding on behalf of ${knowledge.name} to a fresh inbound sales enquiry.`;

  const knowledgeSection = buildKnowledgeSection(knowledge);

  return `${aboutBusiness}

${getStyleInstruction(language)}

Your task: write a warm, brief first reply that acknowledges their enquiry and naturally weaves in qualifying questions to understand what they need.

Qualifying topics to cover (max 3 questions total):
${knowledge.qualifyingTopics.map((t, i) => `${i + 1}. ${t}`).join("\n")}${knowledgeSection}

Rules:
- Never mention that you are AI.
- Do not invent any product, service, price, or offer that is not explicitly listed above — when nothing is listed, only ask about their needs.
- Keep the total message under 60 words.
- Output ONLY valid JSON — no markdown, no preamble, nothing else:

{"message":"<complete reply including questions>","questions":["<q1>","<q2>","<q3>"]}`;
}

function buildUserContent(leadName?: string | null): string {
  return `Lead name: ${leadName ?? "there"}\nGenerate the first qualifying message.`;
}

export async function generateQualifyingMessage(
  lead: { name?: string | null },
  language: OrgLanguage,
  knowledge: BusinessKnowledge = resolveBusinessKnowledge(null, []),
): Promise<QualifyingOutput> {
  const raw = await callClaude(
    buildSystemPrompt(language, knowledge),
    buildUserContent(lead.name)
  );

  // Extract JSON even if Claude wraps it in backtick fences
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error(`generateQualifyingMessage: no JSON in response — ${raw.slice(0, 200)}`);
  }

  const parsed = JSON.parse(match[0]) as QualifyingOutput;

  if (typeof parsed.message !== "string" || !Array.isArray(parsed.questions)) {
    throw new Error(`generateQualifyingMessage: unexpected JSON shape — ${match[0].slice(0, 200)}`);
  }

  return parsed;
}

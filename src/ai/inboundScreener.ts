/**
 * Inbound screener — wraps Claude with defensive parsing.
 *
 * Contract: always returns a result, NEVER throws, and ALWAYS defaults to
 * `isLead: true`. Mirrors classifier.ts, but the fallback direction matters much
 * more here: a screener that fails closed would silently stop a business from
 * answering its customers. Every failure path — LLM down, garbage output,
 * unparseable JSON, unknown verdict — must let the message through as a lead.
 */
import { callClaude } from "@/ai/llmClient";
import { buildScreenSystemPrompt, buildScreenUserContent, type ScreenVerdict } from "@/ai/prompts/screenInbound";
import { resolveBusinessKnowledge, type BusinessKnowledge } from "@/core/org/businessProfile";
import { logger } from "@/lib/logger";

export interface ScreenResult {
  isLead: boolean;
  reason: string;
  /** True when the verdict came from the model rather than a fallback. */
  decided: boolean;
}

/** Anything that isn't an explicit, well-formed "not_a_lead" is a lead. */
const LEAD: Omit<ScreenResult, "reason"> = { isLead: true, decided: false };

// Screening is a short prompt over one message — keep it snappy so the reply
// still lands fast. On timeout we fall through to "lead", which is safe.
const SCREEN_TIMEOUT_MS = 8_000;

export async function screenInboundMessage(
  text: string,
  knowledge: BusinessKnowledge = resolveBusinessKnowledge(null, []),
  senderName?: string | null,
): Promise<ScreenResult> {
  // An empty body can't be judged — let it through rather than dropping a customer.
  if (!text.trim()) return { ...LEAD, reason: "empty message — not screened" };

  let raw: string;
  try {
    raw = await callClaude(
      buildScreenSystemPrompt(knowledge),
      buildScreenUserContent(text, senderName),
      { timeoutMs: SCREEN_TIMEOUT_MS },
    );
  } catch (err) {
    logger.warn({ err: String(err) }, "screenInbound: LLM call failed — treating as lead");
    return { ...LEAD, reason: "screener unavailable" };
  }

  try {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("no JSON object found");

    const parsed  = JSON.parse(match[0]) as Record<string, unknown>;
    const verdict = parsed.verdict;
    const reason  = typeof parsed.reason === "string" && parsed.reason.trim()
      ? parsed.reason.trim()
      : "—";

    // Only an exact, explicit "not_a_lead" suppresses the auto-reply. An unknown
    // or misspelled verdict is treated as a lead, not as a rejection.
    if (verdict === ("not_a_lead" satisfies ScreenVerdict)) {
      return { isLead: false, reason, decided: true };
    }
    if (verdict === ("lead" satisfies ScreenVerdict)) {
      return { isLead: true, reason, decided: true };
    }

    throw new Error(`unrecognised verdict: ${String(verdict)}`);
  } catch (err) {
    logger.warn(
      { rawResponse: raw.slice(0, 200), err: String(err) },
      "screenInbound: parse failed — treating as lead",
    );
    return { ...LEAD, reason: "could not parse screener output" };
  }
}

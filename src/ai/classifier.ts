/**
 * Lead classifier — wraps Claude with defensive parsing.
 *
 * Contract: always returns a ClassifyResult, NEVER throws.
 * If Claude is unavailable or returns garbage, defaults to "warm" and logs.
 */
import type { OrgLanguage } from "@prisma/client";
import { callClaude } from "@/ai/llmClient";
import { buildClassifySystemPrompt, buildClassifyUserContent } from "@/ai/prompts/classifyLead";
import { resolveBusinessKnowledge, type BusinessKnowledge } from "@/core/org/businessProfile";
import { logger } from "@/lib/logger";

export interface ClassifyResult {
  class:  "hot" | "warm" | "cold";
  reason: string;
}

const VALID_CLASSES = new Set(["hot", "warm", "cold"]);

export async function classifyLead(
  leadId: string,
  messages: { direction: string; body: string }[],
  language: OrgLanguage,
  knowledge: BusinessKnowledge = resolveBusinessKnowledge(null, []),
): Promise<ClassifyResult> {
  // ── 1. Call Claude ───────────────────────────────────────────────────────
  let raw: string;
  try {
    raw = await callClaude(
      buildClassifySystemPrompt(language, knowledge),
      buildClassifyUserContent(messages)
    );
  } catch (err) {
    logger.warn({ leadId, err: String(err) }, "classifyLead: LLM call failed — defaulting to warm");
    return { class: "warm", reason: "LLM unavailable" };
  }

  // ── 2. Defensive JSON parse ──────────────────────────────────────────────
  // If Claude wraps output in markdown or returns partial JSON, we still survive.
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("no JSON object found");

    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    const cls = parsed.class;

    if (typeof cls !== "string" || !VALID_CLASSES.has(cls)) {
      throw new Error(`invalid class value: ${String(cls)}`);
    }

    return {
      class:  cls as ClassifyResult["class"],
      reason: typeof parsed.reason === "string" ? parsed.reason : "—",
    };
  } catch (err) {
    logger.warn(
      { leadId, rawResponse: raw.slice(0, 300), err: String(err) },
      "classifyLead: JSON parse failed — defaulting to warm"
    );
    return { class: "warm", reason: "Could not parse AI classification" };
  }
}

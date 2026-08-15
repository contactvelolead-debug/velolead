/**
 * Reads a lead's reply to offered appointment slots.
 *
 * Contract: always returns a result, NEVER throws, and ALWAYS defaults to
 * "no pick". Mirrors inboundScreener.ts in shape, but the safe direction is
 * inverted: a false positive here books a real customer into a time they never
 * agreed to, which the business then has to honour (Moffatt v. Air Canada).
 * A false negative just means the conversation continues normally.
 *
 * Most replies never reach the model at all. We present NUMBERED options, so the
 * overwhelmingly common answer is a bare digit — matched deterministically, for
 * free, with no latency and no chance of a hallucinated index.
 */
import { callClaude } from "@/ai/llmClient";
import {
  buildSlotChoiceSystemPrompt,
  buildSlotChoiceUserContent,
  type SlotChoiceRaw,
} from "@/ai/prompts/parseSlotChoice";
import { parseHhMm } from "@/core/org/bookingConfig";
import type { SlotHint } from "@/core/booking/generateSlots";
import { logger } from "@/lib/logger";

export interface SlotChoice {
  /** 0-based index into the offered slots, or null when nothing was chosen. */
  index: number | null;
  /** Soft preference for a re-offer. Only meaningful when index is null. */
  hint?: SlotHint;
  /** How the answer was reached — "direct" never touched the LLM. */
  via: "direct" | "llm" | "none";
}

const NO_PICK: SlotChoice = { index: null, via: "none" };

// One short prompt over one message. On timeout we fall through to "no pick".
const PARSE_TIMEOUT_MS = 8_000;

/**
 * Bare-number match: "2", "2.", "*2*", "2️⃣", "option 2".
 * Anything with more substance than a number goes to the model instead.
 */
export function parseDirectPick(text: string, offeredCount: number): number | null {
  // A signed or hyphenated number ("-1", "9-8") is not somebody picking option 1.
  // Checked BEFORE punctuation is stripped, which would otherwise turn "-1" into "1".
  if (/-\s*\d/.test(text)) return null;

  const cleaned = text
    // Keycap emoji ("2️⃣") is digit + U+FE0F + U+20E3 — drop the decorations so
    // the digit survives. Written without the /u flag to match the TS target.
    .replace(/[️⃣]/g, "")
    .replace(/[^0-9a-zA-Z ]/g, " ")
    .replace(/\b(option|no|number|num)\b/gi, " ")
    .trim();

  if (!/^\d{1,2}$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isInteger(n) || n < 1 || n > offeredCount) return null;
  return n - 1;
}

function toHint(raw: SlotChoiceRaw): SlotHint | undefined {
  const hint: SlotHint = {};
  const after  = parseHhMm(raw.after ?? undefined);
  const before = parseHhMm(raw.before ?? undefined);
  if (after  !== null) hint.afterMinute  = after;
  if (before !== null) hint.beforeMinute = before;
  if (typeof raw.dayOffset === "number" && Number.isInteger(raw.dayOffset) && raw.dayOffset >= 0 && raw.dayOffset <= 30) {
    hint.dayOffset = raw.dayOffset;
  }
  return Object.keys(hint).length ? hint : undefined;
}

/**
 * @param text     the lead's raw reply
 * @param offered  the slot labels exactly as they were presented, in order
 */
export async function parseSlotChoice(text: string, offered: string[]): Promise<SlotChoice> {
  if (!text.trim() || offered.length === 0) return NO_PICK;

  // ── Fast path: a bare number, which is what most leads actually send ──────
  const direct = parseDirectPick(text, offered.length);
  if (direct !== null) return { index: direct, via: "direct" };

  let raw: string;
  try {
    raw = await callClaude(
      buildSlotChoiceSystemPrompt(offered),
      buildSlotChoiceUserContent(text),
      { timeoutMs: PARSE_TIMEOUT_MS },
    );
  } catch (err) {
    logger.warn({ err: String(err) }, "parseSlotChoice: LLM call failed — treating as no pick");
    return NO_PICK;
  }

  try {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("no JSON object found");
    const parsed = JSON.parse(match[0]) as SlotChoiceRaw;

    const pick = parsed.pick;
    if (typeof pick === "number" && Number.isInteger(pick) && pick >= 1 && pick <= offered.length) {
      return { index: pick - 1, via: "llm" };
    }
    // Out-of-range or non-integer index is a hallucination, not a choice.
    return { index: null, hint: toHint(parsed), via: "llm" };
  } catch (err) {
    logger.warn(
      { rawResponse: raw.slice(0, 200), err: String(err) },
      "parseSlotChoice: parse failed — treating as no pick",
    );
    return NO_PICK;
  }
}

import type { OrgLanguage } from "@prisma/client";

/**
 * EDITABLE — adjust tone/wording freely.
 * These strings are injected verbatim into every Claude prompt for the org.
 */
const STYLE_INSTRUCTIONS: Record<OrgLanguage, string> = {
  EN: "Reply in clear, warm, professional English. Keep messages concise — 2–3 sentences max.",

  HI: "हिंदी में जवाब दें — देवनागरी लिपि में, रोमन नहीं। " +
      "स्वाभाविक और मित्रवत लहजा रखें। " +
      "छोटे, सीधे वाक्य लिखें।",

  HINGLISH:
    "Reply in natural Hinglish — Roman script ONLY (no Devanagari). " +
    "Mix Hindi + English the casual, warm, brief way people actually chat on WhatsApp. " +
    'Example tone: "Bilkul! Main aapki help kar sakta hoon — thoda aur bata sakte ho?"',
};

/** Returns the style instruction string to inject into a Claude system prompt. */
export function getStyleInstruction(language: OrgLanguage): string {
  return STYLE_INSTRUCTIONS[language];
}

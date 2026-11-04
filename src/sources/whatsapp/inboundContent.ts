/**
 * What one inbound WhatsApp message says, whatever its type.
 *
 * Both webhooks used to keep text only, so a voice note from a new number created
 * no lead at all, and one from a known lead was stored nowhere. Voice notes are how
 * many Indian customers ask, so a non-text message now becomes a stored placeholder
 * that the owner can see. The AI is never asked to answer the placeholder.
 */

const NON_TEXT_LABELS: Record<string, string> = {
  audio:    "[voice note]",
  voice:    "[voice note]",
  image:    "[photo]",
  video:    "[video]",
  document: "[document]",
  file:     "[document]",
  sticker:  "[sticker]",
  location: "[location]",
  contacts: "[contact card]",
  contact:  "[contact card]",
};

// Not a customer speaking: nothing to store, nobody to answer.
const IGNORED_TYPES = new Set(["reaction", "system", "request_welcome"]);

export interface InboundContent {
  text:    string;
  nonText: boolean;
}

/** null means there is nothing to handle. Unknown types are kept, never dropped. */
export function inboundContent(type: string, text?: string, caption?: string): InboundContent | null {
  if (IGNORED_TYPES.has(type)) return null;

  const words = text?.trim();
  if (words) return { text: words, nonText: false };

  const label = NON_TEXT_LABELS[type] ?? "[message we could not read]";
  const note  = caption?.trim();
  return { text: note ? `${label} ${note}` : label, nonText: true };
}

/** Meta keeps a tapped button's words and a media caption under a type-specific key. */
export function metaMessageText(msg: Record<string, unknown>): { text?: string; caption?: string } {
  const pick = (o: unknown, key: string): string | undefined => {
    const v = (o as Record<string, unknown> | null | undefined)?.[key];
    return typeof v === "string" ? v : undefined;
  };
  const interactive = msg.interactive as Record<string, unknown> | undefined;
  return {
    text:
      pick(msg.text, "body") ??
      pick(msg.button, "text") ??
      pick(interactive?.button_reply, "title") ??
      pick(interactive?.list_reply, "title"),
    caption: pick(msg.image, "caption") ?? pick(msg.video, "caption") ?? pick(msg.document, "caption"),
  };
}

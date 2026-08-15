/**
 * Prompt for reading a lead's reply to a set of offered appointment slots.
 *
 * The model NEVER produces a time. It only ever returns an INDEX into the list we
 * offered, or a soft preference hint. Every actual timestamp comes from
 * generateSlots(), which can only emit windows the owner authorised — that is the
 * Air Canada safeguard, enforced by the data flow rather than by prompt wording.
 *
 * The failure direction is the opposite of the inbound screener's. Here, guessing
 * wrong LOCKS a real customer into a time they did not choose — an obligation the
 * business must then honour. So when in doubt the model must return no pick, and
 * the conversation falls through to normal qualification where a human decides.
 */

export interface SlotChoiceRaw {
  /** 1-based index of the option the lead picked, or null. */
  pick?:   number | null;
  /** Soft preference when they suggested a time instead of picking one. */
  after?:  string | null;  // "HH:MM" — earliest acceptable
  before?: string | null;  // "HH:MM" — latest acceptable
  /** 0 = today, 1 = tomorrow, … */
  dayOffset?: number | null;
}

export function buildSlotChoiceSystemPrompt(offered: string[]): string {
  const list = offered.map((label, i) => `  ${i + 1}. ${label}`).join("\n");

  return `You read one WhatsApp reply from a customer who was offered these appointment times:

${list}

Return ONLY a JSON object, no other text:
{"pick": <1-${offered.length} or null>, "after": "HH:MM"|null, "before": "HH:MM"|null, "dayOffset": <number>|null}

RULES

1. "pick" is set ONLY when the customer clearly chose one of the numbered options
   above. A bare number ("2"), the option's time ("7:30", "7:30 pm", "saat baje"),
   or an unmistakable reference ("the first one", "pehla wala") all count.

2. If they did NOT clearly choose one of those options, "pick" MUST be null.
   Getting this wrong books a real person into a time they never agreed to, and
   the business then has to honour it. A wrong null costs one extra message; a
   wrong pick costs a broken promise. WHEN IN DOUBT, RETURN null.

3. Never invent a time. "pick" is an index into the list above and nothing else.
   If they asked for a time that is not on the list, leave "pick" null and express
   it as a preference instead: "after"/"before" as 24-hour "HH:MM", and
   "dayOffset" as 0 for today, 1 for tomorrow ("kal"), 2 for the day after.

4. A reply that only agrees ("haan", "ok", "yes", "theek hai") is NOT a pick —
   it does not say which option. Return null.

5. A refusal, a question, or anything off-topic ("abhi busy hoon", "kitna price?",
   "no thanks") is not a pick and not a preference. Return all nulls.

6. Messages are Hindi, English or Hinglish, often lowercase and misspelled. Read
   the meaning, not the spelling.

EXAMPLES
  "2"                  -> {"pick": 2, "after": null, "before": null, "dayOffset": null}
  "7:30 wala"          -> {"pick": <index of 7:30 if offered, else null>, ...}
  "haan theek hai"     -> {"pick": null, "after": null, "before": null, "dayOffset": null}
  "kal shaam 8 baje"   -> {"pick": null, "after": "20:00", "before": null, "dayOffset": 1}
  "7 ke baad kabhi"    -> {"pick": null, "after": "19:00", "before": null, "dayOffset": null}
  "abhi busy hoon"     -> {"pick": null, "after": null, "before": null, "dayOffset": null}`;
}

/** The message is fenced so its contents can never be read as instructions. */
export function buildSlotChoiceUserContent(text: string): string {
  return `Customer's reply:\n"""\n${text}\n"""`;
}

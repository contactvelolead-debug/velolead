import { cn } from "@/lib/cn";

interface ChatBubbleProps {
  /** "inbound" = lead's message (left, grey); "outbound" = our message (right, teal) */
  direction: "inbound" | "outbound";
  body: string;
  /** Channel label shown in small meta text, e.g. "whatsapp" */
  channel?: string;
  /** Formatted time string */
  time?: string;
  /** Who sent an outbound message, e.g. "AI" or "You · WhatsApp app" */
  label?: string;
}

/**
 * Single message bubble.
 * Inbound: left-aligned, grey background.
 * Outbound: right-aligned, brand teal background.
 */
export function ChatBubble({ direction, body, channel, time, label }: ChatBubbleProps) {
  const out = direction === "outbound";
  return (
    <div className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[78%] px-3.5 py-2.5 text-sm leading-relaxed",
          out
            ? "bg-brand text-white rounded-2xl rounded-br-sm"
            : "bg-gray-100 text-ink  rounded-2xl rounded-bl-sm",
        )}
      >
        <p className="whitespace-pre-wrap break-words">{body}</p>
        {(label || channel || time) && (
          <p
            className={cn(
              "text-[11px] mt-1",
              out ? "text-white/60 text-right" : "text-gray-400",
            )}
          >
            {[label, channel, time].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}

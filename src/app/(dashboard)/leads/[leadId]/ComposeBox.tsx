"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { sendMessage } from "./actions";

// targetOrgId is set only on an agency's client view; without it the send would
// resolve to the agency's OWN org and the lead would never be found.
export function ComposeBox({ leadId, targetOrgId }: { leadId: string; targetOrgId?: string }) {
  const [body,      setBody]   = useState("");
  const [error,     setError]  = useState<string | null>(null);
  const [notice,    setNotice] = useState<string | null>(null);
  const [isPending, start]     = useTransition();
  const router                 = useRouter();
  const ref                    = useRef<HTMLTextAreaElement>(null);

  function handleSend() {
    const text = body.trim();
    if (!text || isPending) return;
    setError(null);
    setNotice(null);
    start(async () => {
      const result = await sendMessage(leadId, text, targetOrgId);
      if (result?.error) {
        setError(result.error);
      } else {
        // Sent (including the SMS-template case). A notice is informational, not a
        // failure — show it but still clear the box since a message went out.
        setBody("");
        if (result?.notice) setNotice(result.notice);
        router.refresh();
        ref.current?.focus();
      }
    });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className="mt-3 space-y-2">
      {error && (
        <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
          {notice}
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          ref={ref}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type a message… (Ctrl+Enter to send)"
          rows={2}
          disabled={isPending}
          className="flex-1 px-3.5 py-2.5 border border-border rounded-lg text-sm bg-white text-ink placeholder-gray-400 resize-none leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand disabled:opacity-60 transition-colors"
        />
        <button
          onClick={handleSend}
          disabled={!body.trim() || isPending}
          className="shrink-0 flex items-center justify-center px-4 min-h-[60px] rounded-lg text-sm font-bold transition-all active:scale-[.98] disabled:cursor-not-allowed bg-brand text-white hover:bg-brand-dark disabled:bg-gray-200 disabled:text-gray-400"
        >
          {isPending ? (
            <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
          ) : (
            "Send"
          )}
        </button>
      </div>
      <p className="text-[11px] text-gray-400">
        {targetOrgId
          ? "Sends from this client's WhatsApp number (within the 24-hour reply window). Replying pauses the AI on this lead."
          : "Sends from your connected WhatsApp number (within the 24-hour reply window). Replying pauses the AI on this lead."}
      </p>
    </div>
  );
}

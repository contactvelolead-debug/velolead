"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

/**
 * Remove a client and give the slot back.
 *
 * The confirmation says which of the two things will actually happen, because
 * they are not the same promise: a client that never captured anything is
 * deleted outright, and one with lead history is archived with its leads
 * intact. Warning about data loss that will not happen trains people to click
 * through warnings that matter.
 */
export function RemoveClientButton({
  clientOrgId,
  name,
  leads,
  hasHistory,
}: {
  clientOrgId: string;
  name:        string;
  leads:       number;
  hasHistory:  boolean;
}) {
  const router = useRouter();
  const [error, setError]   = useState<string | null>(null);
  const [isPending, start]  = useTransition();

  const confirmText = hasHistory
    ? `Remove ${name} from your agency?\n\n` +
      `• Their ${leads} lead${leads === 1 ? "" : "s"} are kept, not deleted.\n` +
      `• The client slot is freed straight away, so you can add someone else.\n` +
      `• Their website form, WhatsApp callback and email address stop accepting new leads.\n` +
      `• They disappear from your client list and you cannot open them again.\n\n` +
      `This cannot be undone from here.`
    : `Delete ${name}?\n\n` +
      `Nothing has ever been captured for this business — no leads, no WhatsApp number, ` +
      `no lead source — so it will be deleted completely and the client slot freed.\n\n` +
      `This cannot be undone.`;

  function handleRemove() {
    if (!confirm(confirmText)) return;
    setError(null);
    start(async () => {
      const res = await fetch(`/api/agency/clients?clientOrgId=${encodeURIComponent(clientOrgId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({})) as { error?: unknown };
        setError(typeof d.error === "string" ? d.error : "Couldn't remove this client. Try again.");
        return;
      }
      // The client no longer exists as far as every agency screen is concerned,
      // so there is nothing to return to on this page.
      router.push("/agency");
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-gray-500 leading-relaxed">
        {hasHistory
          ? `Frees the client slot so you can add another business. ${name}'s ${leads} lead${leads === 1 ? "" : "s"} are kept, but they stop receiving new ones and you will not be able to open them again.`
          : "Nothing has been captured for this business yet, so removing it deletes it completely and frees the client slot."}
      </p>
      {error && <p className="text-xs text-hot">{error}</p>}
      <Button variant="secondary" size="sm" onClick={handleRemove} loading={isPending}>
        {hasHistory ? "Remove client" : "Delete client"}
      </Button>
    </div>
  );
}

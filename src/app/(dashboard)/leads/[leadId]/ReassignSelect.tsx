"use client";

import { useTransition } from "react";
import { updateAssignee } from "./actions";

interface User { id: string; name: string | null; email: string }

interface Props {
  leadId:        string;
  currentUserId: string | null;
  users:         User[];
}

export function ReassignSelect({ leadId, currentUserId, users }: Props) {
  const [isPending, startTransition] = useTransition();

  function handleChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value || null;
    startTransition(async () => {
      await updateAssignee(leadId, value);
    });
  }

  return (
    <select
      value={currentUserId ?? ""}
      onChange={handleChange}
      disabled={isPending}
      className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-border text-sm bg-white text-ink transition-colors focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand disabled:opacity-50"
    >
      <option value="">— Unassigned</option>
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name ? `${u.name} (${u.email})` : u.email}
        </option>
      ))}
    </select>
  );
}

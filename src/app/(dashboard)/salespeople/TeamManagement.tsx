"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card, Badge, Input, Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { createInvite, revokeInvite } from "./actions";

interface Member  { id: string; name: string | null; email: string; role: string }
interface Pending { id: string; email: string }
interface Seat    { used: number; cap: number; members: number; pending: number; full: boolean }

export function TeamManagement({
  members, pending, seat, isAdmin,
}: {
  members: Member[];
  pending: Pending[];
  seat:    Seat;
  isAdmin: boolean;
}) {
  const [email, setEmail] = useState("");
  const [msg,   setMsg]   = useState<{ ok?: boolean; error?: string } | null>(null);
  const [isPending, start] = useTransition();
  const router = useRouter();

  function invite() {
    if (!email.trim() || isPending) return;
    setMsg(null);
    start(async () => {
      const r = await createInvite(email.trim());
      setMsg(r);
      if (r.ok) { setEmail(""); router.refresh(); }
    });
  }
  function revoke(id: string) {
    start(async () => { await revokeInvite(id); router.refresh(); });
  }

  const pct = seat.cap > 0 ? Math.min((seat.used / seat.cap) * 100, 100) : 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Team members</p>
        <span className="text-xs text-gray-400">{seat.used} / {seat.cap} seats</span>
      </div>

      {/* Seat usage bar */}
      <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
        <div className={cn("h-full rounded-full transition-all", seat.full ? "bg-warm" : "bg-brand")} style={{ width: `${pct}%` }} />
      </div>

      {/* Invite form — admins only */}
      {isAdmin && (
        <Card className="space-y-2">
          <p className="text-sm font-semibold text-ink">Invite a teammate</p>
          {seat.full ? (
            <p className="text-xs text-warm">
              Seat limit reached. Upgrade your plan in{" "}
              <a href="/billing" className="text-brand hover:underline font-medium">Billing</a> to add more members.
            </p>
          ) : (
            <>
              <div className="flex gap-2">
                <Input
                  type="email"
                  placeholder="teammate@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isPending}
                  className="flex-1"
                />
                <Button variant="primary" onClick={invite} loading={isPending}>Send invite</Button>
              </div>
              <p className="text-xs text-gray-400">
                They sign up with this email and join your team automatically.
              </p>
            </>
          )}
          {msg?.ok    && <p className="text-xs text-valid">✓ Invite sent.</p>}
          {msg?.error && <p className="text-xs text-hot">{msg.error}</p>}
        </Card>
      )}

      {/* Members + pending invites */}
      <div className="space-y-2">
        {members.map((m) => (
          <Card key={m.id} padding="sm" className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-sm text-ink truncate">{m.name ?? m.email}</p>
              {m.name && <p className="text-xs text-gray-400 truncate">{m.email}</p>}
            </div>
            <Badge variant={m.role === "ADMIN" ? "new" : "neutral"}>{m.role}</Badge>
          </Card>
        ))}

        {pending.map((p) => (
          <Card key={p.id} padding="sm" className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-sm text-ink truncate">{p.email}</p>
              <p className="text-xs text-gray-400">Invitation pending</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge variant="pending-pay">Pending</Badge>
              {isAdmin && (
                <button
                  onClick={() => revoke(p.id)}
                  disabled={isPending}
                  className="text-xs font-semibold text-hot hover:underline disabled:opacity-50"
                >
                  Revoke
                </button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

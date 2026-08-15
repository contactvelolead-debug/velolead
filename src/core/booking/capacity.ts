/**
 * How much of the owner's day is already spoken for.
 *
 * Capacity is COMPUTED from live appointment rows, never stored in a counter.
 * That means it can't drift, and — because a PROPOSED hold is bounded by
 * `createdAt > now - holdMinutes` — expired holds free themselves with no reaper
 * job, no cron, and no cleanup migration.
 *
 * A PROPOSED appointment holds capacity on EVERY slot it offered. That is
 * deliberate: while a lead is deciding between 7:00 and 7:30, neither can be
 * promised to somebody else, or two leads would arrive to the same 1-person
 * visit. Only CONFIRMED appointments count towards the per-DAY ceiling, since
 * an undecided lead should not make the owner's day look full.
 *
 * One query per proposal, tallied in memory — never one query per slot.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/db/prisma";
import { istDayIndex, type SlotUsage } from "@/core/booking/generateSlots";

/**
 * Either the shared client or an interactive-transaction client. The confirm path
 * MUST pass its `tx` so the re-count runs on the same connection that holds the
 * advisory lock — otherwise the count could be answered by a different pooled
 * connection and the lock would protect nothing.
 */
type Db = Prisma.TransactionClient | typeof db;

/** Read the ISO slot strings a PROPOSED appointment is holding. */
function readProposedSlots(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string");
}

/**
 * Usage for one org across the booking horizon.
 *
 * Org-scoped by construction: `orgId` is on the query itself, never inferred
 * from the caller's slot list.
 */
export async function loadSlotUsage(
  orgId:       string,
  horizonEnd:  Date,
  holdMinutes: number,
  now = new Date(),
): Promise<SlotUsage> {
  const holdCutoff = new Date(now.getTime() - holdMinutes * 60_000);

  const rows = await db.appointment.findMany({
    where: {
      orgId,
      OR: [
        // Locked time inside the horizon. `gte: now` drops past appointments,
        // which can never collide with a slot we are about to offer.
        { status: "CONFIRMED", scheduledFor: { gte: now, lte: horizonEnd } },
        // Live holds — anything older than the hold window is already free.
        { status: "PROPOSED",  createdAt: { gt: holdCutoff } },
      ],
    },
    select: { status: true, scheduledFor: true, proposedSlots: true },
  });

  const perSlot = new Map<string, number>();
  const perDay  = new Map<number, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

  for (const r of rows) {
    if (r.status === "CONFIRMED") {
      if (!r.scheduledFor) continue; // defensive: CONFIRMED always has a time
      bump(perSlot, r.scheduledFor.toISOString());
      const day = istDayIndex(r.scheduledFor);
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    } else {
      // An undecided lead blocks each offered slot, but not the whole day.
      for (const iso of readProposedSlots(r.proposedSlots)) bump(perSlot, iso);
    }
  }

  return { perSlot, perDay };
}

/**
 * Re-count ONE slot at confirm time, inside the advisory lock.
 *
 * loadSlotUsage answers "what can we offer?"; this answers "is this exact slot
 * still free right now?" — the question that decides whether two leads replying
 * "1" at the same instant both get the same 7:00 PM visit.
 *
 * `excludeAppointmentId` is the appointment being confirmed: its own PROPOSED
 * hold must not count against itself.
 */
export async function countSlotHolders(
  orgId:                string,
  slot:                 Date,
  holdMinutes:          number,
  excludeAppointmentId: string,
  now = new Date(),
  client: Db = db,
): Promise<number> {
  const holdCutoff = new Date(now.getTime() - holdMinutes * 60_000);

  const rows = await client.appointment.findMany({
    where: {
      orgId,
      id: { not: excludeAppointmentId },
      OR: [
        { status: "CONFIRMED", scheduledFor: slot },
        { status: "PROPOSED",  createdAt: { gt: holdCutoff } },
      ],
    },
    select: { status: true, scheduledFor: true, proposedSlots: true },
  });

  const iso = slot.toISOString();
  let n = 0;
  for (const r of rows) {
    if (r.status === "CONFIRMED") {
      if (r.scheduledFor?.toISOString() === iso) n++;
    } else if (readProposedSlots(r.proposedSlots).includes(iso)) {
      n++;
    }
  }
  return n;
}

/** CONFIRMED appointments already booked on the same IST day as `slot`. */
export async function countDayConfirmed(
  orgId:                string,
  slot:                 Date,
  excludeAppointmentId: string,
  client: Db = db,
): Promise<number> {
  const day      = istDayIndex(slot);
  const dayStart = new Date(day * 86_400_000 - 5.5 * 3_600_000);
  const dayEnd   = new Date(dayStart.getTime() + 86_400_000);

  return client.appointment.count({
    where: {
      orgId,
      id:           { not: excludeAppointmentId },
      status:       "CONFIRMED",
      scheduledFor: { gte: dayStart, lt: dayEnd },
    },
  });
}

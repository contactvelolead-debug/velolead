/**
 * The free-trial offer, in one place.
 *
 * Only the first TRIAL_SLOTS businesses to sign up on production get the 7-day
 * trial; everyone after that picks a plan first. The point is to learn what a
 * trial actually converts into without leaving the door open to a hundred
 * agencies running on it for free.
 *
 * A trial shows the WHOLE product — agency view, client businesses, seats — but
 * answers at most TRIAL_LEAD_CAP leads. A lead is where the money goes (a Claude
 * call per reply); at the Agency 5 allowance of 2,500 a single unpaid trial could
 * cost around ₹5,000 in the worst case. 150 is ample to judge the product in a week.
 *
 * Counting is by row, not by lock: two signups in the same instant at slot 29 can
 * both get a trial. One extra trial is not worth serialising every signup for.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "@/db/prisma";

/** How many businesses get the free trial. */
export const TRIAL_SLOTS = 30;

/** Orgs created before this (development-era test accounts) never use a slot. */
export const TRIAL_OFFER_STARTS = new Date("2026-09-19T00:00:00+05:30");

/** Leads a trial may auto-answer. */
export const TRIAL_LEAD_CAP = 150;

type Counter = Pick<PrismaClient, "organization"> | Prisma.TransactionClient;

/** Trial places still open. */
export async function trialSlotsLeft(client: Counter = db): Promise<number> {
  const used = await client.organization.count({
    where: { trialEndsAt: { not: null }, createdAt: { gte: TRIAL_OFFER_STARTS } },
  });
  return Math.max(0, TRIAL_SLOTS - used);
}

/**
 * When a brand-new org's trial should end — or null when the places are gone, in
 * which case the org starts with no access until it subscribes (the dashboard
 * sends it straight to /billing).
 */
export async function trialEndsAtForNewOrg(
  client: Counter,
  days: number,
  now: Date = new Date(),
): Promise<Date | null> {
  return (await trialSlotsLeft(client)) > 0
    ? new Date(now.getTime() + days * 24 * 60 * 60 * 1000)
    : null;
}

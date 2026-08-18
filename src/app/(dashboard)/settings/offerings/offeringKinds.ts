/**
 * The kinds of thing an org can sell.
 *
 * Deliberately its OWN module, not an export from actions.ts.
 *
 * Next.js requires every export of a `"use server"` file to be an async
 * function. A plain constant exported from one does not fail the build — it is
 * silently replaced on the client by a server-reference proxy. The client then
 * crashes at render with `TypeError: c.map is not a function`, and because that
 * happens inside a client component the page's error boundary swallows it into
 * "Couldn't load offerings" — which points at the database, where nothing is
 * wrong. Keeping shared constants outside the server module removes the trap.
 */
export const OFFERING_KINDS = ["product", "service", "course", "package", "other"] as const;

export type OfferingKind = (typeof OFFERING_KINDS)[number];

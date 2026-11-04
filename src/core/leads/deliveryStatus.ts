/**
 * Picks the failed deliveries out of a Meta `statuses` array. Pure and kept apart
 * from recordDeliveryFailure so it can be tested without a database.
 */
export interface FailedStatus {
  id:     string;
  code?:  unknown;
  reason?: unknown;
}

export function failedMetaStatuses(statuses: unknown[]): FailedStatus[] {
  const out: FailedStatus[] = [];
  for (const raw of statuses) {
    const s = raw as { id?: unknown; status?: unknown; errors?: unknown } | null;
    if (s?.status !== "failed" || typeof s.id !== "string") continue;
    const error = Array.isArray(s.errors) ? (s.errors[0] as { code?: unknown; title?: unknown } | undefined) : undefined;
    out.push({ id: s.id, code: error?.code, reason: error?.title });
  }
  return out;
}

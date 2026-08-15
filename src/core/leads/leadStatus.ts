// TODO: implement in the pipeline step.
import type { LeadStatus } from "@prisma/client";

export async function transitionStatus(_leadId: string, _next: LeadStatus): Promise<void> {
  throw new Error("transitionStatus not yet implemented");
}

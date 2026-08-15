"use server";
/**
 * Server action: manually add a lead from the dashboard.
 *
 * Calls ingestLead() directly — same pipeline as Meta / website form / IndiaMART.
 * providerLeadId is null so the same person can be added multiple times if needed
 * (each call creates a new lead row since NULLs are distinct in the unique constraint).
 */
import { redirect } from "next/navigation";
import { requireOrg } from "@/auth/requireOrg";
import { ingestLead } from "@/core/leads/ingestLead";
import { normalizePhone } from "@/core/leads/normalizePhone";

export async function addLeadManually(formData: FormData): Promise<void> {
  const { orgId } = await requireOrg();

  const name    = (formData.get("name")    as string | null)?.trim()  || null;
  const phone   = normalizePhone(formData.get("phone") as string | null);
  const email   = (formData.get("email")   as string | null)?.trim()  || null;
  const message = (formData.get("message") as string | null)?.trim()  || null;

  if (!name && !phone && !email) {
    // At least one contact field is required — let the page handle the error.
    // Server actions can't return validation errors directly without useFormState;
    // for V1, redirect back with an error flag.
    redirect("/leads/new?error=contact_required");
  }

  const { leadId } = await ingestLead({
    orgId,
    sourceId:       null,  // manual — no external LeadSource row
    providerLeadId: null,  // allow re-adding the same person
    name,
    email,
    phone,
    rawPayload: { source: "manual", name, phone, email, message, addedAt: new Date().toISOString() },
  });

  redirect(`/leads/${leadId}`);
}

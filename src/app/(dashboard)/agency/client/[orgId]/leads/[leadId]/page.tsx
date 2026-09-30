/**
 * An agency reading — and replying to — one of its client's leads.
 *
 * Without this page nobody could see what the AI said to a client's lead: the
 * agency view stopped at the list, and a client org has no users of its own to
 * sign in as. "Can I see what it said?" is the question every agency asks.
 */
import { requireAgencyAccess } from "@/auth/requireAgencyAccess";
import { LeadDetail } from "@/app/(dashboard)/leads/[leadId]/LeadDetail";

export const dynamic = "force-dynamic";

export default async function ClientLeadPage({
  params,
}: {
  params: { orgId: string; leadId: string };
}) {
  // The layout guards the route, this guards the data: a layout's check is not
  // a guarantee the page's own reads are scoped. clientOrgId comes from the
  // matched row (parent agency + not archived), never from params, and every
  // read in LeadDetail is scoped by it — so a lead id belonging to any other
  // org, including another agency's client, is simply not found.
  const { clientOrgId } = await requireAgencyAccess(params.orgId);

  return (
    <LeadDetail
      orgId={clientOrgId}
      leadId={params.leadId}
      targetOrgId={clientOrgId}
      backHref={`/agency/client/${clientOrgId}/leads`}
    />
  );
}

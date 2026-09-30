import { requireOrg } from "@/auth/requireOrg";
import { LeadDetail } from "./LeadDetail";

export const dynamic = "force-dynamic";

export default async function LeadPage({ params }: { params: { leadId: string } }) {
  const { orgId } = await requireOrg();
  return <LeadDetail orgId={orgId} leadId={params.leadId} backHref="/leads" />;
}

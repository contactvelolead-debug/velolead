import Link from "next/link";
import { requireAgencyAccess } from "@/auth/requireAgencyAccess";
import { leadRepo } from "@/db/repositories/leadRepo";
import { Card, Badge, EmptyState } from "@/components/ui";
import type { BadgeVariant } from "@/components/ui";

export const dynamic = "force-dynamic";

function timeAgo(date: Date): string {
  const s = Math.floor((Date.now() - date.getTime()) / 1000);
  if (s < 60)    return "just now";
  if (s < 3600)  return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

const SCORE_VARIANT: Record<string, BadgeVariant> = { HOT: "hot", WARM: "warm", COLD: "cold" };

export default async function ClientLeadsPage({ params }: { params: { orgId: string } }) {
  const { clientOrgId, clientOrg } = await requireAgencyAccess(params.orgId);
  const leads = await leadRepo.findMany(clientOrgId, { take: 100 });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-ink">{clientOrg.name} — Leads</h2>
        <span className="text-xs text-gray-400">{leads.length}</span>
      </div>

      {leads.length === 0 ? (
        <EmptyState icon="📭" title="No leads yet" description="This client hasn't received any leads." />
      ) : (
        <div className="space-y-2.5">
          {leads.map((lead) => {
            const scoreVar = lead.score ? SCORE_VARIANT[lead.score] : null;
            return (
              // The row opens the conversation — before this, the list was the end of
              // the road and nobody could read what the AI said to a client's lead.
              <Link key={lead.id} href={`/agency/client/${clientOrgId}/leads/${lead.id}`} className="block">
              <Card padding="sm" className="flex items-center justify-between gap-3 hover:bg-canvas transition-colors">
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-ink truncate">{lead.name ?? "Unknown"}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{lead.phone ?? lead.email ?? "—"} · {timeAgo(lead.createdAt)}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {scoreVar && <Badge variant={scoreVar}>{lead.score}</Badge>}
                  <Badge variant="neutral">{lead.status}</Badge>
                </div>
              </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

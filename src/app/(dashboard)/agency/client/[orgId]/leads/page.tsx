import Link from "next/link";
import { requireAgencyAccess } from "@/auth/requireAgencyAccess";
import { leadRepo, withPausedLeads } from "@/db/repositories/leadRepo";
import { Card, Badge, EmptyState, TakeoverBadge } from "@/components/ui";
import { getWaitingSince } from "@/core/leads/humanTakeover";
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

export default async function ClientLeadsPage({
  params,
  searchParams,
}: {
  params:        { orgId: string };
  searchParams?: { view?: string };
}) {
  const { clientOrgId, clientOrg } = await requireAgencyAccess(params.orgId);
  // Newest 100, plus paused leads of any age (verified client id for both).
  const [newest, paused] = await Promise.all([
    leadRepo.findMany(clientOrgId, { take: 100 }),
    leadRepo.findPaused(clientOrgId),
  ]);
  const allLeads = withPausedLeads(newest, paused);

  // Leads someone took over by hand (AI paused) — scoped to the VERIFIED client id.
  const waiting      = await getWaitingSince(clientOrgId, allLeads.filter((l) => l.aiPausedAt).map((l) => l.id));
  const viewYours    = searchParams?.view === "yours";
  const waitingCount = Array.from(waiting.values()).filter(Boolean).length;
  const leads        = viewYours ? allLeads.filter((l) => waiting.has(l.id)) : allLeads;
  const base         = `/agency/client/${clientOrgId}/leads`;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-ink">{clientOrg.name} — Leads</h2>
        <span className="text-xs text-gray-400">{leads.length}</span>
      </div>

      {(waiting.size > 0 || viewYours) && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm">
          <span className="text-blue-900">
            {viewYours
              ? "Showing only leads handled by a person."
              : <>🙋 <strong>{waiting.size}</strong> lead{waiting.size === 1 ? "" : "s"} handled by a person{waitingCount > 0 ? <> — <strong>{waitingCount}</strong> waiting for a reply</> : null}.</>}
          </span>
          <Link href={viewYours ? base : `${base}?view=yours`} className="shrink-0 font-semibold text-blue-800 hover:underline">
            {viewYours ? "Show all" : "Waiting for a person →"}
          </Link>
        </div>
      )}

      {leads.length === 0 ? (
        viewYours
          ? <EmptyState icon="🤖" title="Nothing waiting on a person" description="The AI is handling every lead for this client." />
          : <EmptyState icon="📭" title="No leads yet" description="This client hasn't received any leads." />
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
                  {waiting.has(lead.id) && <TakeoverBadge waitingSince={waiting.get(lead.id) ?? null} />}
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

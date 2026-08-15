import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { resolveRoutingConfig } from "@/core/routing/routeLead";
import { PageHeader } from "@/components/ui";
import { RoutingForm } from "./RoutingForm";

export const dynamic = "force-dynamic";

export default async function RoutingSettingsPage() {
  const { orgId } = await requireOrg();

  // 30-day window — same window routeLead()'s round-robin uses for balancing.
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [org, salespeople, assignmentRows] = await Promise.all([
    db.organization.findUnique({ where: { id: orgId }, select: { config: true } }),
    db.user.findMany({
      where:   { orgId },
      select:  { id: true, name: true, email: true, role: true },
      orderBy: { createdAt: "asc" },
    }),
    db.lead.groupBy({
      by:     ["assignedToId"],
      where:  { orgId, assignedAt: { gte: since } },
      _count: { id: true },
    }),
  ]);

  const config = resolveRoutingConfig(org?.config);

  // userId → leads assigned in the last 30 days
  const counts: Record<string, number> = {};
  for (const row of assignmentRows) {
    if (row.assignedToId) counts[row.assignedToId] = row._count.id;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Routing"
        subtitle="How new leads are assigned to your team."
      />
      <RoutingForm config={config} salespeople={salespeople} counts={counts} />
    </div>
  );
}

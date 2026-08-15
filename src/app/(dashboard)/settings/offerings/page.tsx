import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { PageHeader } from "@/components/ui";
import { OfferingsEditor } from "./OfferingsEditor";

export const dynamic = "force-dynamic";

export default async function OfferingsSettingsPage() {
  const { orgId } = await requireOrg();

  // Org-scoped read — active first, then catalog order (matches the resolver).
  const offerings = await db.offering.findMany({
    where:   { orgId },
    orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      kind: true,
      description: true,
      priceText: true,
      options: true,
      active: true,
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Offerings"
        subtitle="Your catalog — the products, services, courses or packages you sell. The AI uses this to answer leads accurately and never invents prices."
      />
      <OfferingsEditor offerings={offerings} />
    </div>
  );
}

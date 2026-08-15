import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { resolveFollowUpConfig } from "@/core/pipeline/scheduleFollowUps";
import { PageHeader } from "@/components/ui";
import { FollowUpForm } from "./FollowUpForm";

export const dynamic = "force-dynamic";

export default async function FollowUpsSettingsPage() {
  const { orgId } = await requireOrg();

  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });

  // Same resolver the scheduler uses — config or sensible defaults
  const config = resolveFollowUpConfig(org?.config);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Follow-ups"
        subtitle="Timed reminders sent automatically until a lead replies."
      />
      <FollowUpForm config={config} />
    </div>
  );
}

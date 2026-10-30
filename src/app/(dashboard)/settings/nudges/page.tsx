import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { resolveNudgeConfig } from "@/core/org/nudgeConfig";
import { PageHeader } from "@/components/ui";
import { NudgeForm } from "./NudgeForm";

export const dynamic = "force-dynamic";

export default async function NudgeSettingsPage() {
  const { orgId } = await requireOrg();

  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });

  // Same resolver nudgeOwner uses, so the form can never show a value the
  // pipeline would silently clamp to something else.
  const c = resolveNudgeConfig(org?.config);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reminders"
        subtitle="How hard we chase you when a lead turns hot."
      />
      <NudgeForm
        initial={{
          enabled:         c.enabled,
          intervalMinutes: c.intervalMinutes,
          maxAttempts:     c.maxAttempts,
          quietStart:      c.quietHours.start,
          quietEnd:        c.quietHours.end,
          handBackMinutes: c.handBackMinutes,
        }}
      />
    </div>
  );
}

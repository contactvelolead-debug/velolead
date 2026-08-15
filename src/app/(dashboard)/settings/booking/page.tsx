import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { resolveBookingConfig, bookingIntentEnabled } from "@/core/org/bookingConfig";
import { PageHeader } from "@/components/ui";
import { BookingForm } from "./BookingForm";

export const dynamic = "force-dynamic";

export default async function BookingSettingsPage() {
  const { orgId } = await requireOrg();

  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });

  const c = resolveBookingConfig(org?.config);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Booking"
        subtitle="Let the AI lock a time with a ready lead, from windows you choose."
      />
      <BookingForm
        initial={{
          // resolveBookingConfig folds "has a window" into enabled; the form must
          // show the owner's raw INTENT so a half-finished setup still renders as on.
          enabled:          bookingIntentEnabled(org?.config),
          availability:     c.availability,
          slotMinutes:      c.slotMinutes,
          durationMins:     c.durationMins,
          maxPerSlot:       c.maxPerSlot,
          maxPerDay:        c.maxPerDay,
          minNoticeMinutes: c.minNoticeMinutes,
          horizonDays:      c.horizonDays,
          holdMinutes:      c.holdMinutes,
          offerCount:       c.offerCount,
        }}
      />
    </div>
  );
}

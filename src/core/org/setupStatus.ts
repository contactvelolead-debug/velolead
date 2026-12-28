/**
 * "Is this org actually able to work?" — the setup + trial state behind the
 * dashboard banners.
 *
 * Several states used to fail silently and each one looks like a broken product:
 *   1. WhatsApp never connected      → no lead ever gets a first message
 *   2. Gupshup templates not approved→ first contact is deferred, then given up on
 *      (or never created at all, on a manual connect — the quietest failure of the lot)
 *   3. No business description       → the AI talks generically to EVERY lead and
 *                                      cannot answer anything about what they sell
 *   4. No owner WhatsApp number      → hot-lead alerts quietly fall back to email
 *   5. Booking on with no availability→ hot leads silently skip the slot offer
 * …plus a trial that ends with no warning and hard-redirects the org to /billing.
 *
 * This resolver returns at most ONE setup notice (the most blocking one) so the
 * dashboard never turns into a wall of warnings, plus the trial countdown.
 */
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { resolveBillingState } from "@/core/billing/billingScope";
import { bookingIntentEnabled, resolveBookingConfig } from "@/core/org/bookingConfig";
import { resolveOwnerWhatsappNumber, ownerNumberIsBusinessNumber } from "@/core/org/ownerNotify";
import { ownerWhatsappEnvDefault } from "@/core/org/ownerEnvFallback";
import { isManagedMetaConfig, TEMPLATE_STATUS_SELF_MANAGED, TEMPLATE_STATUS_PROVISION_FAILED } from "@/messaging/whatsapp/waCreds";

export type SetupSeverity = "critical" | "warning";

export interface SetupNotice {
  severity: SetupSeverity;
  title:    string;
  body:     string;
  ctaLabel: string;
  ctaHref:  string;
}

export interface TrialNotice {
  daysLeft: number;
  /** ≤2 days left reads as urgent rather than informational. */
  urgent:   boolean;
}

export interface OrgSetupStatus {
  notice: SetupNotice | null;
  trial:  TrialNotice | null;
}

/** Show the trial countdown only once it is genuinely close. */
const TRIAL_WARN_DAYS   = 5;
const TRIAL_URGENT_DAYS = 2;

function readConfig(config: unknown): Record<string, unknown> {
  return config && typeof config === "object" && !Array.isArray(config)
    ? (config as Record<string, unknown>)
    : {};
}

/**
 * Resolve the single most important setup notice plus the trial countdown.
 * Org-scoped; one WhatsAppAccount read and one Organization read.
 */
export async function getOrgSetupStatus(orgId: string): Promise<OrgSetupStatus> {
  const [org, wa, billing] = await Promise.all([
    db.organization.findUnique({
      where:  { id: orgId },
      select: { config: true },
    }),
    db.whatsAppAccount.findUnique({
      where:  { orgId },
      select: { provider: true, providerConfig: true, status: true, connectedAt: true, displayPhoneNumber: true },
    }),
    // Trial belongs to the PAYING org — an agency's client inherits its countdown
    // instead of showing none. A solo customer resolves to itself.
    resolveBillingState(orgId),
  ]);

  // ── Trial countdown ───────────────────────────────────────────────────────
  let trial: TrialNotice | null = null;
  if (billing.trialEndsAt) {
    const msLeft = billing.trialEndsAt.getTime() - Date.now();
    if (msLeft > 0) {
      const daysLeft = Math.ceil(msLeft / 86_400_000);
      if (daysLeft <= TRIAL_WARN_DAYS) {
        trial = { daysLeft, urgent: daysLeft <= TRIAL_URGENT_DAYS };
      }
    }
  }

  // ── Has a reply EVER reached us? ──────────────────────────────────────────
  // The one symptom of a missing Gupshup callback URL is silence: leads are
  // messaged, they answer, and nothing arrives. No error is raised anywhere,
  // because from our side nothing happened. The finish-setup checklist that asks
  // for the URL disappears once templates are confirmed, so an org that skipped
  // it has no signal at all. Counting inbound messages is the only evidence we
  // have — one is enough to prove the webhook works.
  let everReceivedReply = true;
  if (wa?.provider === "gupshup" && wa.connectedAt) {
    const inbound = await db.message.findFirst({
      where:  { orgId, direction: "INBOUND" },
      select: { id: true },
    });
    everReceivedReply = Boolean(inbound);
  }

  // ── Setup notices, most blocking first ────────────────────────────────────
  const notice = resolveSetupNotice(org?.config, wa, everReceivedReply);
  return { notice, trial };
}

export function resolveSetupNotice(
  orgConfig: unknown,
  wa: { provider: string; providerConfig: unknown; status: string; connectedAt?: Date | null; displayPhoneNumber?: string | null } | null,
  everReceivedReply = true,
): SetupNotice | null {
  // 1. No WhatsApp at all → nothing in the pipeline can send. Most blocking.
  //    The global env fallback only exists for dev; in production it is blank by
  //    design (an org must message from its OWN number), so treat it as unset.
  if (!wa) {
    return {
      severity: "critical",
      title:    "WhatsApp isn't connected yet",
      body:     "Until you connect your WhatsApp Business number, new leads are captured but never messaged.",
      ctaLabel: "Connect WhatsApp",
      ctaHref:  "/settings/channels",
    };
  }

  if (wa.status === "needs_reconnect") {
    return {
      severity: "critical",
      title:    "Your WhatsApp connection needs attention",
      body:     "We can't send from your number right now, so new leads aren't getting a first message.",
      ctaLabel: "Reconnect WhatsApp",
      ctaHref:  "/settings/channels",
    };
  }

  // 2. Gupshup templates still awaiting Meta approval → first contact is deferred
  //    (retried for ~3h, then given up on). Silent until now.
  if (wa.provider === "gupshup") {
    const providerCfg = readConfig(wa.providerConfig);
    const status      = providerCfg.templateStatus;

    // 2a. Connected by hand rather than through 1-click signup: nothing ever
    //     provisioned the templates, so there is no status to report at all.
    //     This is the quietest failure in the product — templatesPending() reads
    //     a STRING, so an absent status defers nothing, first contact is attempted,
    //     and the provider rejects it per lead. The owner sees leads arrive and
    //     never get messaged, with no error anywhere. Warn, but do not block:
    //     an owner who created the templates in the Gupshup dashboard themselves
    //     is genuinely fine, and deferring their leads would make things worse.
    if (status === TEMPLATE_STATUS_SELF_MANAGED) {
      // Owner-managed templates in their own Gupshup account. Nothing to warn
      // about and nothing we can verify — see templatesPending().
    } else if (typeof status !== "string") {
      return {
        severity: "warning",
        title:    "Check your WhatsApp message templates",
        body:     "This number was connected manually, so we could not create your message templates automatically. Without them, leads who arrive from a form or ad can't be sent a first message. Create them in your Gupshup dashboard, or reconnect using 1-click signup.",
        ctaLabel: "Open WhatsApp settings",
        ctaHref:  "/settings/channels",
      };
    }

    if (status === TEMPLATE_STATUS_PROVISION_FAILED) {
      return {
        severity: "critical",
        title:    "We couldn't create your message templates",
        body:     "Your number is connected, but setting up your templates failed, so leads from a form or ad can't be sent a first message. Try again from WhatsApp settings — it usually works on a second attempt.",
        ctaLabel: "Try again",
        ctaHref:  "/settings/channels",
      };
    }

    if (status.toLowerCase() !== "approved") {
      const rejected = status.toLowerCase() === "rejected";
      return {
        severity: rejected ? "critical" : "warning",
        title:    rejected
          ? "Your WhatsApp templates were rejected"
          : "Your WhatsApp templates are awaiting approval",
        body:     rejected
          ? "Meta rejected your message templates, so new leads can't receive a first message. Resubmit them to start responding again."
          : "Meta is still reviewing your message templates. New leads are saved and will be messaged automatically as soon as approval lands — usually within a few hours.",
        ctaLabel: rejected ? "Fix templates" : "Check approval status",
        ctaHref:  "/settings/channels",
      };
    }
  }

  // 2c. A Meta org whose templates Velolead created. Manually connected Meta orgs
  //     fail this check and hear nothing, because we do not track their templates.
  if (wa.provider === "meta_cloud" && isManagedMetaConfig(wa.providerConfig)) {
    const status = readConfig(wa.providerConfig).templateStatus;
    if (status === TEMPLATE_STATUS_PROVISION_FAILED) {
      return {
        severity: "critical",
        title:    "We couldn't create your message templates",
        body:     "Your leads are saved, but leads from a form or ad can't be sent a first message until these exist. We keep retrying automatically. If this stays for more than an hour, contact Velolead support.",
        ctaLabel: "Open WhatsApp settings",
        ctaHref:  "/settings/channels",
      };
    }
    if (status === "rejected") {
      return {
        severity: "critical",
        title:    "Meta has blocked one of your message templates",
        body:     "A template was rejected or paused by Meta, so leads from a form or ad can't be sent a first message. Your leads are saved. Please contact Velolead support so we can fix it.",
        ctaLabel: "Open WhatsApp settings",
        ctaHref:  "/settings/channels",
      };
    }
    if (status !== "approved") {
      return {
        severity: "warning",
        title:    "Your WhatsApp templates are awaiting approval",
        body:     "Meta is reviewing your message templates, which can take up to 24 hours. New leads are saved and will be messaged automatically as soon as approval lands.",
        ctaLabel: "Open WhatsApp settings",
        ctaHref:  "/settings/channels",
      };
    }
  }

  // 2b. Connected, past the settling-in period, and not one reply has ever
  //     arrived. Overwhelmingly this is a callback URL that was never pasted —
  //     the one setup step whose failure produces no error anywhere, on either
  //     side. Held for 24 hours so a brand-new org is not told it is broken
  //     before anyone has had a chance to answer.
  if (wa?.provider === "gupshup" && !everReceivedReply && wa.connectedAt) {
    const connectedFor = Date.now() - new Date(wa.connectedAt).getTime();
    if (connectedFor > 24 * 60 * 60 * 1000) {
      return {
        severity: "critical",
        title:    "No replies have ever reached you",
        body:     "Your number has been connected for over a day and not one customer reply has arrived. That almost always means the callback URL is missing from your Gupshup webhook settings — copy it from Channels and paste it there.",
        ctaLabel: "Get your callback URL",
        ctaHref:  "/settings/channels",
      };
    }
  }

  // 3. No business description → the AI runs on the GENERIC profile. It asks
  //    "what exactly are you looking for?" and, with an empty catalog, cannot
  //    answer a single question about price, product or timeline. Nothing errors
  //    and nothing else warns, so the owner concludes the AI is weak rather than
  //    unconfigured — which is why this ranks above the owner-number notice:
  //    email alerts are merely degraded, but a generic AI damages every single
  //    conversation with a real customer.
  const business = readConfig(orgConfig).business;
  const description =
    business && typeof business === "object" && !Array.isArray(business)
      ? (business as Record<string, unknown>).description
      : undefined;
  if (typeof description !== "string" || !description.trim()) {
    return {
      severity: "warning",
      title:    "Tell the AI what your business does",
      body:     "Right now it can only ask generic questions and can't answer anything about what you sell — so every lead gets a vague conversation. One line about your business fixes it.",
      ctaLabel: "Add my business details",
      ctaHref:  "/settings/org",
    };
  }

  // 4. No owner WhatsApp number → hot-lead alerts silently fall back to email,
  //    which defeats the "run it all from WhatsApp" promise.
  const ownerPhone = resolveOwnerWhatsappNumber(orgConfig, ownerWhatsappEnvDefault());
  if (!ownerPhone) {
    return {
      severity: "warning",
      title:    "Add your WhatsApp number for hot-lead alerts",
      body:     "Hot leads are currently emailed instead of pushed to your phone. Add your number to get them on WhatsApp with a call-now button.",
      ctaLabel: "Add my number",
      ctaHref:  "/settings/org",
    };
  }

  // 4b. The alert number IS the business number. WhatsApp cannot deliver a
  //     message from a number to itself, so every owner send skips WhatsApp
  //     (resolveOwnerAlertPhone) and hot leads arrive by email. Easy to reach:
  //     onboarding saves this number before WhatsApp is connected. Say so plainly
  //     instead of letting the owner wonder why their phone stays quiet.
  if (ownerNumberIsBusinessNumber(orgConfig, ownerWhatsappEnvDefault(), wa)) {
    return {
      severity: "warning",
      title:    "Hot-lead alerts are coming to your email",
      body:     "Your alert number is the same as your business WhatsApp number, and WhatsApp can't send a message from a number to itself. Your leads are still answered, and every conversation is on your Leads page. To get alerts on WhatsApp too, enter your own personal WhatsApp number.",
      ctaLabel: "Change alert number",
      ctaHref:  "/settings/org",
    };
  }

  // 5. Booking switched on but no usable window → every hot lead silently skips
  //    the offer and falls back to the plain alert. The owner thinks the feature
  //    is running; nothing happens. Least blocking, so it is checked last.
  if (bookingIntentEnabled(orgConfig) && resolveBookingConfig(orgConfig).availability.length === 0) {
    return {
      severity: "warning",
      title:    "Booking is on, but you haven't set any available times",
      body:     "The AI can only offer times you've authorised, so right now it can't book anything. Add at least one weekly window to start locking appointments.",
      ctaLabel: "Set my availability",
      ctaHref:  "/settings/booking",
    };
  }

  return null;
}

/**
 * /onboarding — three steps, one URL.
 *
 *   Step 1  "Where should we send your hot leads?"  → owner WhatsApp number
 *   Step 2  "What does your business do?"           → business profile
 *   Step 3  lead source
 *
 * Both live at /onboarding so every existing redirect into this route (the Facebook
 * OAuth callback sends ?error=…) keeps working untouched.
 *
 * Step 1 exists because hot-lead alerts resolve their destination from
 * Organization.config.ownerWhatsappNumber. With it unset they silently fall back to
 * email — so a brand-new customer got zero WhatsApp alerts and no hint why, in a
 * product whose whole promise is "run it from WhatsApp". It is skippable, but it is
 * asked FIRST because it matters more than the lead source.
 *
 * Step 2 exists for the same reason. Without a business description the AI runs on
 * the generic profile: it asks "what exactly are you looking for?" and, with an
 * empty catalog, cannot answer a single question about price or product. Nothing
 * errors and nothing warns — the owner simply concludes the AI is weak. Asking here
 * costs thirty seconds; discovering it after a real lead costs that lead.
 */
import Link from "next/link";
import { Card } from "@/components/ui";
import { requireOrg } from "@/auth/requireOrg";
import { db } from "@/db/prisma";
import { env } from "@/lib/env";
import { saveOwnerWhatsappNumber, saveBusinessProfile } from "./actions";

const ERRORS: Record<string, string> = {
  denied:          "You cancelled the Facebook login. Try again when ready.",
  state_mismatch:  "Security check failed — please try connecting again.",
  no_pages:        "No Facebook Pages found. You must be an admin of at least one Page.",
  oauth_failed:    "Something went wrong during Facebook login. Please try again.",
  missing_params:  "The login flow was incomplete. Please try again.",
  session_expired: "Your login session expired. Please start again.",
  bad_number:      "That doesn't look like a valid WhatsApp number. Include your 10-digit mobile.",
};

export const dynamic = "force-dynamic";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: { error?: string; step?: string };
}) {
  const { orgId, user } = await requireOrg();

  const org = await db.organization.findUnique({
    where:  { id: orgId },
    select: { config: true },
  });
  const config =
    org?.config && typeof org.config === "object" && !Array.isArray(org.config)
      ? (org.config as Record<string, unknown>)
      : {};
  const hasOwnerNumber = typeof config.ownerWhatsappNumber === "string" && config.ownerWhatsappNumber.length > 0;

  const business =
    config.business && typeof config.business === "object" && !Array.isArray(config.business)
      ? (config.business as Record<string, unknown>)
      : {};
  const hasBusiness =
    typeof business.description === "string" && business.description.trim().length > 0;

  const errorMsg = searchParams.error ? ERRORS[searchParams.error] : null;

  // Steps are skippable and resumable: each is shown only while it is still
  // unanswered, and `?step=` lets the owner jump straight past one. An invited
  // teammate skips both — org-wide settings are not theirs to make.
  const isAdmin = user.role === "ADMIN";
  const step    = searchParams.step;

  if (isAdmin && !hasOwnerNumber && step !== "business" && step !== "source") {
    return <WhatsAppStep errorMsg={errorMsg} />;
  }
  if (isAdmin && !hasBusiness && step !== "source") {
    return <BusinessStep errorMsg={errorMsg} />;
  }
  return <SourceStep errorMsg={errorMsg} showStepper={isAdmin} />;
}

// ── Shared chrome ─────────────────────────────────────────────────────────────

function Stepper({ current }: { current: 1 | 2 | 3 }) {
  return (
    <div className="flex items-center gap-2" aria-label={`Step ${current} of 3`}>
      {([1, 2, 3] as const).map((n) => (
        <span
          key={n}
          className={
            n <= current
              ? "h-1.5 flex-1 rounded-full bg-brand"
              : "h-1.5 flex-1 rounded-full bg-gray-200"
          }
        />
      ))}
      <span className="ml-1 text-xs font-semibold text-gray-400 shrink-0">{current}/3</span>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="flex gap-2.5 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
      <span className="shrink-0">⚠</span>
      <span>{message}</span>
    </div>
  );
}

// ── Step 1 — owner WhatsApp number ────────────────────────────────────────────

function WhatsAppStep({ errorMsg }: { errorMsg: string | null }) {
  return (
    <Card className="space-y-5">
      <Stepper current={1} />

      <div>
        <span className="text-3xl" aria-hidden>💬</span>
        <h1 className="mt-2 text-xl font-bold text-ink">
          Where should we send your hot leads?
        </h1>
        <p className="mt-1.5 text-sm text-gray-500 leading-relaxed">
          When a lead replies and looks serious, we message you on WhatsApp with their
          name, number and a call-now button — so you never have to log in to catch one.
        </p>
      </div>

      {errorMsg && <ErrorBox message={errorMsg} />}

      <form action={saveOwnerWhatsappNumber} className="space-y-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ownerWhatsappNumber" className="text-sm font-semibold text-ink">
            Your WhatsApp number
          </label>
          <div className="flex items-center gap-2">
            <span className="px-3 py-2.5 min-h-[44px] flex items-center rounded-lg border border-border bg-gray-50 text-sm font-semibold text-gray-500 shrink-0">
              +91
            </span>
            <input
              id="ownerWhatsappNumber"
              name="ownerWhatsappNumber"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              required
              placeholder="98765 43210"
              className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-border text-sm bg-white text-ink placeholder-gray-400 transition-colors focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
            />
          </div>
          <p className="text-xs text-gray-400">
            Your own personal WhatsApp number. If your business has only one WhatsApp number,
            use the skip link below — WhatsApp can&apos;t send a message from a number to itself, so
            alerts will come to your email instead. You can change this later in Settings.
          </p>
        </div>

        <button
          type="submit"
          className="flex items-center justify-center gap-2 w-full min-h-[52px] rounded-xl bg-brand hover:bg-brand-dark active:scale-[.98] text-white font-bold text-sm transition-colors"
        >
          Continue →
        </button>
      </form>

      <div className="pt-2 border-t border-border text-center">
        <Link
          href="/onboarding?step=business"
          className="text-xs text-gray-400 hover:text-ink transition-colors"
        >
          Skip — I&apos;ll get alerts by email for now →
        </Link>
      </div>
    </Card>
  );
}

// ── Step 2 — what this business actually does ─────────────────────────────────

function BusinessStep({ errorMsg }: { errorMsg: string | null }) {
  return (
    <Card className="space-y-5">
      <Stepper current={2} />

      <div>
        <span className="text-3xl" aria-hidden>🏪</span>
        <h1 className="mt-2 text-xl font-bold text-ink">
          What does your business do?
        </h1>
        <p className="mt-1.5 text-sm text-gray-500 leading-relaxed">
          This is what the AI uses to talk to your leads. Without it, it can only ask
          generic questions and can&apos;t answer anything about what you sell.
        </p>
      </div>

      {errorMsg && <ErrorBox message={errorMsg} />}

      <form action={saveBusinessProfile} className="space-y-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="businessDescription" className="text-sm font-semibold text-ink">
            In one or two lines
          </label>
          <textarea
            id="businessDescription"
            name="businessDescription"
            rows={3}
            maxLength={400}
            required
            placeholder="We sell and install modular kitchens in Pune. ₹1.5L–₹6L, installed in 3 weeks."
            className="w-full px-3.5 py-2.5 rounded-lg border border-border text-sm bg-white text-ink placeholder-gray-400 leading-relaxed resize-y transition-colors focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
          />
          <p className="text-xs text-gray-400">
            Plain language, the way you&apos;d tell a customer. Works for any business —
            clinic, coaching, solar, property, software.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="qualifyingTopics" className="text-sm font-semibold text-ink">
            What should the AI find out? <span className="font-normal text-gray-400">(optional)</span>
          </label>
          <textarea
            id="qualifyingTopics"
            name="qualifyingTopics"
            rows={3}
            maxLength={1200}
            placeholder="budget, how soon they need it, their area"
            className="w-full px-3.5 py-2.5 rounded-lg border border-border text-sm bg-white text-ink placeholder-gray-400 leading-relaxed resize-y transition-colors focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
          />
          <p className="text-xs text-gray-400">
            One per line, up to 6. Leave blank and we&apos;ll use sensible defaults.
          </p>
        </div>

        <button
          type="submit"
          className="flex items-center justify-center gap-2 w-full min-h-[52px] rounded-xl bg-brand hover:bg-brand-dark active:scale-[.98] text-white font-bold text-sm transition-colors"
        >
          Continue →
        </button>
      </form>

      <div className="pt-2 border-t border-border space-y-2 text-center">
        <p className="text-xs text-gray-500">
          You can add prices, FAQs and policies later in Settings — the more the AI
          knows, the less you have to answer yourself.
        </p>
        <Link
          href="/onboarding?step=source"
          className="inline-block text-xs text-gray-400 hover:text-ink transition-colors"
        >
          Skip for now →
        </Link>
      </div>
    </Card>
  );
}

// ── Step 3 — connect a lead source ────────────────────────────────────────────

function SourceStep({
  errorMsg,
  showStepper,
}: {
  errorMsg: string | null;
  showStepper: boolean;
}) {
  // Meta Lead Ads needs an approved Facebook app. Without META_APP_ID the OAuth
  // route can only fail, so a brand-new signup must never be shown that button —
  // it would be the very first thing they click, and it would break.
  // Env-driven: setting META_APP_ID after approval restores the Facebook flow
  // with no code change.
  const metaAvailable = Boolean(env.META_APP_ID);

  return (
    <Card className="space-y-5">
      {showStepper && <Stepper current={3} />}

      {/* Icon + headline */}
      <div>
        <span className="text-3xl" aria-hidden>⚡</span>
        <h1 className="mt-2 text-xl font-bold text-ink">
          {metaAvailable ? "Connect your Facebook Page" : "Where do your leads come from?"}
        </h1>
        <p className="mt-1.5 text-sm text-gray-500 leading-relaxed">
          {metaAvailable
            ? "Velolead auto-responds to every new Meta lead within 60 seconds — in Hinglish, so nothing falls through the cracks. Takes under 3 minutes."
            : "Velolead auto-responds to every new lead within 60 seconds, in Hinglish. Pick how your leads reach you — most businesses are live in under 3 minutes."}
        </p>
      </div>

      {/* Error state */}
      {errorMsg && <ErrorBox message={errorMsg} />}

      {metaAvailable ? (
        <>
          {/* Facebook OAuth button — Meta brand blue, not overridden by token system */}
          <a
            href="/api/auth/facebook"
            className="flex items-center justify-center gap-2.5 w-full min-h-[52px] rounded-xl font-bold text-white text-sm active:scale-[.98] transition-all"
            style={{ background: "#1877F2" }}
          >
            {/* Facebook logomark */}
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
            </svg>
            Continue with Facebook
          </a>

          {/* What happens next */}
          <ul className="space-y-1.5">
            {[
              "Select the Facebook Page running your Lead Ads",
              "Velolead subscribes to your lead webhook automatically",
              "New leads get an AI qualifying message in seconds",
            ].map((step, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-gray-400">
                <span className="mt-0.5 font-bold text-brand shrink-0">{i + 1}</span>
                {step}
              </li>
            ))}
          </ul>

          {/* Other sources — Facebook is not the only way in, and saying so up front
              stops an owner without Meta Lead Ads from stalling here. */}
          <div className="pt-3 border-t border-border space-y-2">
            <p className="text-xs text-gray-500">
              No Facebook Lead Ads? You can also capture leads from your website form,
              IndiaMART, or by forwarding portal emails.
            </p>
            <Link
              href="/sources"
              className="inline-block text-xs font-semibold text-brand hover:text-brand-dark transition-colors"
            >
              See all lead sources →
            </Link>
          </div>
        </>
      ) : (
        <>
          {/* Direct Facebook connect needs an approved Meta app. Until then, never
              show a button that dead-ends on a Facebook error — lead the owner to
              Email-to-Lead, which captures Facebook's own lead-notification emails
              and every portal that emails leads. Same pipeline, same 60 seconds. */}
          <Link
            href="/sources/email"
            className="flex items-center justify-center gap-2.5 w-full min-h-[52px] rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-sm active:scale-[.98] transition-all"
          >
            📧 Forward my lead emails
          </Link>

          <ul className="space-y-1.5">
            {[
              "Works with 99acres, MagicBricks, JustDial, IndiaMART — and Facebook's lead emails",
              "Set one auto-forward rule in Gmail; nothing else to install",
              "Every lead gets an AI qualifying message within 60 seconds",
            ].map((step, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-gray-400">
                <span className="mt-0.5 font-bold text-brand shrink-0">{i + 1}</span>
                {step}
              </li>
            ))}
          </ul>

          <div className="pt-3 border-t border-border space-y-2.5">
            <div className="flex items-start gap-2.5 px-3 py-2.5 bg-blue-50 border border-blue-200 rounded-lg">
              <span className="text-base shrink-0" aria-hidden>📱</span>
              <div>
                <p className="text-xs font-semibold text-blue-800">
                  Direct Facebook connect — coming soon
                </p>
                <p className="text-xs text-blue-700 mt-0.5 leading-relaxed">
                  One-click Lead Ads sync is in review with Meta. Until it lands,
                  forwarding your Facebook lead emails captures exactly the same
                  leads, just as fast.
                </p>
              </div>
            </div>

            <p className="text-xs text-gray-500">
              Prefer a different route? Website form, Google Ads and IndiaMART all work today.
            </p>
            <Link
              href="/sources"
              className="inline-block text-xs font-semibold text-brand hover:text-brand-dark transition-colors"
            >
              See all lead sources →
            </Link>
          </div>
        </>
      )}

      {/* Skip */}
      <div className="pt-2 border-t border-border text-center">
        <Link
          href="/leads"
          className="text-xs text-gray-400 hover:text-ink transition-colors"
        >
          Skip for now — I&apos;ll connect later →
        </Link>
      </div>
    </Card>
  );
}

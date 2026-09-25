import { LogoMark } from "@/components/ui/LogoMark";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { TIERS, type Tier } from "@/billing/planTiers";
import { TRIAL_SLOTS, trialSlotsLeft } from "@/core/billing/trialOffer";

export const metadata = { title: "WhatsApp lead response for Indian businesses" };

// The public front door — and the page a payment-gateway reviewer lands on.
//
// This used to be a bare redirect to /dashboard, so every signed-out visitor,
// including Razorpay checking what this business sells and for how much, landed on
// a sign-in form with no product, no price and no policy links anywhere. Signed-in
// users still go straight to the app; nobody who uses Velolead ever sees this page.
//
// Prices are read from the plan ladder in planTiers.ts and never typed here. A
// public price that disagrees with the checkout is a refund dispute waiting to
// happen, so there is exactly one place a price can change.

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const INDIVIDUAL = TIERS.filter((t) => t.clients === 0);
const AGENCY     = TIERS.filter((t) => t.clients > 0);

const PRIMARY_CTA =
  "inline-flex items-center justify-center w-full sm:w-auto px-5 min-h-[52px] rounded-lg bg-brand text-white text-base font-semibold hover:bg-brand-dark";
const SECONDARY_CTA =
  "inline-flex items-center justify-center w-full sm:w-auto px-5 min-h-[52px] rounded-lg bg-white border border-border text-ink text-base font-semibold hover:bg-canvas";

const STEPS = [
  {
    title: "A lead comes in",
    body:  "From your website form, IndiaMART, Google Ads, or a WhatsApp message to your number.",
  },
  {
    title: "Answered in under a minute",
    body:  "Velolead replies on WhatsApp and asks your qualifying questions in Hindi, Hinglish or English.",
  },
  {
    title: "You call the serious ones",
    body:  "Only leads that are ready to buy are sent to your WhatsApp, with their number, so you know who to call first.",
  },
];

export default async function HomePage() {
  const { userId } = await auth();
  if (userId) redirect("/dashboard");

  // Free trials go to the first TRIAL_SLOTS businesses only. The page says how
  // many are left — and stops promising one the moment they are gone.
  const slotsLeft = await trialSlotsLeft();
  const trialOpen = slotsLeft > 0;
  const cta       = trialOpen ? "Start free trial" : "Get started";

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink">
      <header className="border-b border-border bg-white">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 group">
            <LogoMark className="w-[22px] h-[22px] text-brand" />
            <span className="font-extrabold text-ink tracking-tightest group-hover:text-brand transition-colors">Velolead</span>
          </Link>
          <nav className="flex items-center gap-4 text-sm">
            <a href="#pricing" className="text-gray-500 hover:text-ink">Pricing</a>
            <Link href="/sign-in" className="text-gray-500 hover:text-ink">Sign in</Link>
            <Link
              href="/sign-up"
              className="hidden sm:inline-flex items-center px-3 min-h-[36px] rounded-md bg-brand text-white font-semibold hover:bg-brand-dark"
            >
              {cta}
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="max-w-3xl mx-auto px-4 pt-14 pb-10 text-center">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
            Every lead answered on WhatsApp in under a minute
          </h1>
          <p className="mt-4 text-base sm:text-lg text-gray-600 leading-relaxed">
            Velolead is subscription software for Indian businesses. It replies to every new
            enquiry on WhatsApp, qualifies it in Hindi or Hinglish, and sends you only the
            leads that are ready to buy.
          </p>
          <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link href="/sign-up" className={PRIMARY_CTA}>{trialOpen ? "Start 7-day free trial" : "Get started"}</Link>
            <a href="#pricing" className={SECONDARY_CTA}>See pricing</a>
          </div>
          <p className="mt-3 text-sm text-gray-400">
            {trialOpen
              ? `No card required. Free trials are open to the first ${TRIAL_SLOTS} businesses — ${slotsLeft} left.`
              : "Free trial places are all taken. Choose a plan to get started."}
          </p>
        </section>

        <section className="max-w-5xl mx-auto px-4 pb-14">
          <ol className="grid gap-4 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="bg-white border border-border rounded-xl shadow-card p-5">
                <p className="text-xs font-bold tracking-wide text-brand">STEP {i + 1}</p>
                <p className="mt-1 font-semibold">{s.title}</p>
                <p className="mt-1.5 text-sm text-gray-600 leading-relaxed">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="pricing" className="border-t border-border bg-white">
          <div className="max-w-5xl mx-auto px-4 py-14">
            <h2 className="text-2xl font-extrabold tracking-tight text-center">Pricing</h2>
            <p className="mt-2 text-center text-sm text-gray-600">
              Monthly subscription in Indian rupees. Pay yearly and get two months free. Cancel anytime.
            </p>

            <div className="mt-8 grid gap-4 sm:grid-cols-3">
              {INDIVIDUAL.map((t) => <PlanCard key={t.slug} tier={t} cta={cta} />)}
            </div>

            <h3 className="mt-14 text-lg font-bold">For agencies managing client businesses</h3>
            <p className="mt-1 text-sm text-gray-600">
              One login, a separate dashboard for every client, and a lead allowance pooled across all of them.
              {trialOpen && " Every free trial includes agency mode, so you can add client businesses while you test."}
            </p>
            <div className="mt-4 overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[700px] text-sm">
                <thead className="bg-canvas text-left text-gray-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Plan</th>
                    <th className="px-4 py-3 font-semibold">Client businesses</th>
                    <th className="px-4 py-3 font-semibold">Leads / month</th>
                    <th className="px-4 py-3 font-semibold">Team members</th>
                    <th className="px-4 py-3 font-semibold text-right">Price / month</th>
                    <th className="px-4 py-3"><span className="sr-only">Start</span></th>
                  </tr>
                </thead>
                <tbody>
                  {AGENCY.map((t) => (
                    <tr key={t.slug} className="border-t border-border">
                      <td className="px-4 py-3 font-semibold">{t.name}</td>
                      <td className="px-4 py-3">Up to {t.clients}</td>
                      <td className="px-4 py-3">{t.leadCap.toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3">{t.seats}</td>
                      <td className="px-4 py-3 text-right font-semibold">{rupees(t.monthly)}</td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href="/sign-up"
                          className="inline-flex items-center justify-center px-3 min-h-[36px] rounded-md bg-brand text-white text-xs font-bold whitespace-nowrap hover:bg-brand-dark"
                        >
                          {cta}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="mt-6 text-xs text-gray-500 leading-relaxed">
              Lead limits are a monthly fair-use ceiling. Past it, new leads are still saved,
              but automatic replies pause until the next month or an upgrade. WhatsApp messaging
              charges are billed by your WhatsApp provider to your own account, not by Velolead.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-canvas">
        <div className="max-w-5xl mx-auto px-4 py-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-gray-500">
          <p>© {new Date().getFullYear()} Velolead</p>
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <Link href="/about" className="hover:text-ink">About</Link>
            <Link href="/terms" className="hover:text-ink">Terms</Link>
            <Link href="/privacy" className="hover:text-ink">Privacy</Link>
            <Link href="/refund" className="hover:text-ink">Refund &amp; Cancellation</Link>
            <Link href="/shipping" className="hover:text-ink">Shipping &amp; Delivery</Link>
            <Link href="/contact" className="hover:text-ink">Contact</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function PlanCard({ tier, cta }: { tier: Tier; cta: string }) {
  return (
    <div className="flex flex-col bg-white border border-border rounded-xl shadow-card p-5">
      <p className="font-bold">{tier.name}</p>
      <p className="mt-3">
        <span className="text-3xl font-extrabold tracking-tight">{rupees(tier.monthly)}</span>
        <span className="text-sm text-gray-500"> / month</span>
      </p>
      <p className="mt-1 text-sm text-gray-600">
        Up to {tier.leadCap.toLocaleString("en-IN")} leads a month
      </p>
      <ul className="mt-4 flex-1 space-y-2 text-sm text-gray-700">
        {tier.features.map((f) => (
          <li key={f} className="flex gap-2">
            <span className="text-brand" aria-hidden="true">✓</span>
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <Link href="/sign-up" className={`mt-5 ${SECONDARY_CTA} sm:w-full`}>{cta}</Link>
    </div>
  );
}

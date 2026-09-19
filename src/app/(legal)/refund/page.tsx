export const metadata = { title: "Refund & Cancellation Policy — Velolead" };

// NOTE: Practical starting template, not legal advice. Have a lawyer review.
// Razorpay requires a publicly reachable refund/cancellation policy before it
// will activate a live account — this page exists to satisfy that and to set
// honest expectations with customers.
export default function RefundPage() {
  const updated = "19 September 2026";
  return (
    <article className="max-w-none space-y-5 text-sm leading-relaxed text-gray-700">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">Refund &amp; Cancellation Policy</h1>
        <p className="text-gray-400 mt-1">Last updated: {updated}</p>
      </div>

      <p>
        Velolead is a subscription service. We would rather you decide before you pay
        than ask for money back afterwards, which is why we offer a free trial with no
        card required while trial places last.
      </p>

      <Section title="1. Free trial">
        <p>
          While trial places last, new organisations get a <strong>7-day free trial</strong>
          with full access and no payment details required. Once they are gone, a plan is
          chosen before starting. If you do not subscribe after a trial, it simply ends and
          nothing is charged. Your leads and data stay in your account.
        </p>
      </Section>

      <Section title="2. Cancelling a subscription">
        <ul className="list-disc pl-5 space-y-1">
          <li>You can cancel at any time from <strong>Settings → Billing</strong>, or by emailing us.</li>
          <li>Cancellation stops the next renewal. It is not retroactive.</li>
          <li>Your access continues until the end of the period you have already paid for.</li>
          <li>Your lead data remains available for export until the period ends.</li>
        </ul>
      </Section>

      <Section title="3. Refunds on monthly plans">
        <p>
          Monthly fees are charged for the period ahead and are non-refundable once the
          period has started. You keep access for the rest of that month.
        </p>
      </Section>

      <Section title="4. Refunds on annual plans">
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong>Within 7 days</strong> of the first annual charge: full refund, provided the
            account has not exceeded 100 auto-responded leads in that period.
          </li>
          <li>
            <strong>After 7 days</strong>: no refund for the unused remainder, but you may cancel
            renewal at any time.
          </li>
        </ul>
      </Section>

      <Section title="5. Payment errors">
        <p>
          Duplicate charges, failed transactions that were still debited, and amounts
          charged after a confirmed cancellation are refunded in full. Tell us and we
          will fix it — these are our mistakes, not exceptions to a policy.
        </p>
      </Section>

      <Section title="6. Service failure">
        <p>
          If a fault on our side prevented the service from responding to your leads for
          a sustained period, contact us. We will assess it and may credit or refund the
          affected period. Outages caused by WhatsApp, Meta, or your own messaging
          provider are outside our control and are handled case by case.
        </p>
      </Section>

      <Section title="7. How refunds are paid">
        <ul className="list-disc pl-5 space-y-1">
          <li>Approved refunds are issued to the <strong>original payment method</strong> via Razorpay.</li>
          <li>We initiate the refund within <strong>3 business days</strong> of approving it.</li>
          <li>Your bank or card issuer typically credits it within <strong>5–7 business days</strong> after that.</li>
          <li>Applicable taxes are refunded in the same proportion as the fee.</li>
        </ul>
      </Section>

      <Section title="8. How to request a refund">
        <p>
          Email <a href="mailto:support@velolead.in" className="text-brand hover:underline">support@velolead.in</a>{" "}
          from the email address on the account, with the organisation name and the
          payment date. We respond within 2 business days.
        </p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-bold text-ink">{title}</h2>
      {children}
    </section>
  );
}

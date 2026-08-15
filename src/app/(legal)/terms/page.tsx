export const metadata = { title: "Terms of Service — Velolead" };

// NOTE: Practical starting template, not legal advice. Have a lawyer review.
export default function TermsPage() {
  const updated = "4 June 2026";
  return (
    <article className="max-w-none space-y-5 text-sm leading-relaxed text-gray-700">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">Terms of Service</h1>
        <p className="text-gray-400 mt-1">Last updated: {updated}</p>
      </div>

      <p>
        These terms govern your use of Velolead. By creating an account you agree to them.
      </p>

      <Section title="1. The service">
        <p>
          Velolead auto-responds to and qualifies inbound leads, and surfaces the
          hottest ones to you. Features and limits depend on your subscription plan.
        </p>
      </Section>

      <Section title="2. Subscriptions &amp; billing">
        <ul className="list-disc pl-5 space-y-1">
          <li>Plans are billed monthly or yearly via Razorpay; access requires an active subscription.</li>
          <li>Plan limits (e.g. monthly lead volume, team seats) are enforced. Over a lead cap, automated outreach pauses but your leads are still captured.</li>
          <li>You may cancel anytime; access continues to the end of the paid period. Fees already paid are non-refundable except where required by law.</li>
        </ul>
      </Section>

      <Section title="3. Acceptable use">
        <ul className="list-disc pl-5 space-y-1">
          <li>You must have a lawful basis and consent to contact the leads you process.</li>
          <li>You must comply with WhatsApp, Meta, and TRAI/DLT messaging rules.</li>
          <li>No spam, unlawful, or abusive use of the messaging features.</li>
        </ul>
      </Section>

      <Section title="4. Your data &amp; responsibilities">
        <p>
          You own your lead data. You are responsible for the accuracy of contact
          details you upload and for your communications with your leads.
        </p>
      </Section>

      <Section title="5. Availability &amp; liability">
        <p>
          The service is provided &quot;as is&quot;. We work hard on reliability but do not
          guarantee uninterrupted service. To the extent permitted by law, our liability
          is limited to the fees you paid in the preceding three months.
        </p>
      </Section>

      <Section title="6. Changes &amp; contact">
        <p>
          We may update these terms; material changes will be notified in-app or by email.
          Questions: <a href="mailto:support@velolead.in" className="text-brand hover:underline">support@velolead.in</a>.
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

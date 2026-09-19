export const metadata = { title: "Terms of Service — Velolead" };

// NOTE: Practical starting template, not legal advice. Have a lawyer review.
export default function TermsPage() {
  const updated = "19 September 2026";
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
          <li>While trial places last, new organisations get a 7-day free trial with no card required. Once they are gone, a paid plan is needed to start.</li>
          <li>You may cancel anytime; access continues to the end of the paid period. See our <a href="/refund" className="text-brand hover:underline">Refund &amp; Cancellation Policy</a> for when money is returned.</li>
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

      <Section title="5. Personal data — who is responsible for what">
        <p>
          Your leads&apos; personal data belongs to you and to them, never to us. Under
          India&apos;s Digital Personal Data Protection Act, 2023:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong>You are the Data Fiduciary.</strong> You decide who is contacted and why,
            and you are responsible for having a lawful basis and notice/consent for it.
          </li>
          <li>
            <strong>We are your Data Processor.</strong> We process that data only to run the
            service, and only on your instructions.
          </li>
        </ul>
        <p>These terms are the written contract required between the two roles. We undertake to:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>process lead data <strong>only</strong> to deliver Velolead to you — never to sell it, rent it, market to your leads on our own behalf, or train our own models on it;</li>
          <li>keep it strictly segregated per organisation, so no other customer can reach it;</li>
          <li>encrypt access tokens at rest and restrict staff access to what operating the service requires;</li>
          <li>use only the sub-processors listed in our <a href="/privacy" className="text-brand hover:underline">Privacy Policy</a>, and remain answerable to you for them;</li>
          <li>notify you <strong>without undue delay</strong>, and in any case within 72 hours of becoming aware, of a personal-data breach affecting your data;</li>
          <li>help you respond to a data-principal request (access, correction, erasure) that reaches you about data held in Velolead;</li>
          <li>let you export your data at any time, and delete your organisation&apos;s data on request or within 90 days of your account closing.</li>
        </ul>
        <p>
          AI qualification is performed by our model provider strictly as a
          sub-processor for generating your replies and classifications.
        </p>
      </Section>

      <Section title="6. Availability &amp; liability">
        <p>
          The service is provided &quot;as is&quot;. We work hard on reliability but do not
          guarantee uninterrupted service. To the extent permitted by law, our liability
          is limited to the fees you paid in the preceding three months.
        </p>
      </Section>

      <Section title="7. Changes &amp; contact">
        <p>
          We may update these terms; material changes will be notified in-app or by email.
          Questions: <a href="mailto:support@velolead.in" className="text-brand hover:underline">support@velolead.in</a>, or see <a href="/contact" className="text-brand hover:underline">Contact Us</a>.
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

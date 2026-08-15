export const metadata = { title: "Privacy Policy — Velolead" };

// NOTE: This is a practical starting template, not legal advice. Have a lawyer
// review before relying on it for Razorpay/Meta activation.
export default function PrivacyPage() {
  const updated = "4 June 2026";
  return (
    <article className="prose-sm max-w-none space-y-5 text-sm leading-relaxed text-gray-700">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">Privacy Policy</h1>
        <p className="text-gray-400 mt-1">Last updated: {updated}</p>
      </div>

      <p>
        Velolead (&quot;we&quot;, &quot;us&quot;) provides a lead-response and CRM service for
        businesses in India. This policy explains what data we process and why.
      </p>

      <Section title="1. Information we process">
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>Account data</strong> — your name, email, and organisation, via our auth provider (Clerk).</li>
          <li><strong>Lead data</strong> — contact details (name, phone, email) and enquiry messages submitted by your prospects through Meta Lead Ads, your website form, IndiaMART, or manual entry.</li>
          <li><strong>Conversation data</strong> — messages exchanged with leads over WhatsApp, SMS, and email.</li>
          <li><strong>Usage &amp; billing data</strong> — plan, payments (via Razorpay), and product analytics.</li>
        </ul>
      </Section>

      <Section title="2. How we use it">
        <ul className="list-disc pl-5 space-y-1">
          <li>To respond to and qualify your leads automatically and surface the hottest ones to you.</li>
          <li>To provide analytics and shareable reports.</li>
          <li>To process subscription payments and operate the service.</li>
        </ul>
      </Section>

      <Section title="3. Sub-processors">
        <p>We share data only with the providers needed to run the service:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Clerk (authentication)</li>
          <li>Anthropic (AI lead qualification)</li>
          <li>Meta / WhatsApp Cloud API, MSG91 (SMS), Resend (email) — messaging</li>
          <li>Razorpay (payments)</li>
          <li>Our cloud host and PostgreSQL database</li>
        </ul>
      </Section>

      <Section title="4. Data retention">
        <p>
          Lead and account records are kept for the life of your account. Event/audit
          logs are retained for 12 months. You can request deletion of your organisation&apos;s
          data at any time (see contact below).
        </p>
      </Section>

      <Section title="5. Security">
        <p>
          Access tokens are encrypted at rest, secrets are stored only in server
          environment variables, and all access is scoped to your organisation.
        </p>
      </Section>

      <Section title="6. Your rights">
        <p>
          You may request access, correction, or deletion of your data. As a business
          using Velolead, you are responsible for having a lawful basis to process your
          leads&apos; data and for your own privacy obligations to them.
        </p>
      </Section>

      <Section title="7. Contact">
        <p>
          Questions or requests: <a href="mailto:support@velolead.in" className="text-brand hover:underline">support@velolead.in</a>.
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

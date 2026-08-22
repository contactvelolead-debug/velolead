export const metadata = { title: "Privacy Policy — Velolead" };

// NOTE: This is a practical starting template, not legal advice. Have a lawyer
// review before relying on it for Razorpay/Meta activation.
export default function PrivacyPage() {
  const updated = "22 August 2026";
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

      <p className="rounded-md border border-border bg-canvas p-3">
        <strong>Two kinds of people appear in this policy.</strong> If you are a{" "}
        <strong>business using Velolead</strong>, we hold your account data and act as your
        service provider. If you are a <strong>customer who enquired with such a business</strong>,
        that business decides how your data is used — we only process it on their
        instructions. Under the Digital Personal Data Protection Act, 2023 they are the
        Data Fiduciary and we are their Data Processor. Requests about your enquiry should
        go to the business you contacted.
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
          <li>Clerk — authentication</li>
          <li>Anthropic — AI lead qualification and reply drafting</li>
          <li>Gupshup and Meta / WhatsApp Cloud API — WhatsApp messaging</li>
          <li>MSG91 — SMS</li>
          <li>Resend — email</li>
          <li>Razorpay — payments</li>
          <li>Render — application hosting</li>
          <li>Supabase — managed PostgreSQL database</li>
        </ul>
        <p>
          We do not sell or rent personal data, we do not share it for advertising, and we
          do not use your lead data to train AI models. Some sub-processors operate
          outside India; transfers are made only as permitted by applicable law.
        </p>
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
          environment variables, and all access is scoped to your organisation — a query
          can never cross from one customer&apos;s data into another&apos;s.
        </p>
        <p>
          If a breach affects your data we will notify you without undue delay, and in any
          case within 72 hours of becoming aware of it, along with what we know and what
          we are doing about it.
        </p>
      </Section>

      <Section title="6. Your rights">
        <p>
          You may request access, correction, or deletion of your data. As a business
          using Velolead, you are responsible for having a lawful basis to process your
          leads&apos; data and for your own privacy obligations to them.
        </p>
      </Section>

      <Section title="7. Contact &amp; grievances">
        <p>
          Questions or requests: <a href="mailto:support@velolead.in" className="text-brand hover:underline">support@velolead.in</a>.
          Our Grievance Officer and full business details are on the{" "}
          <a href="/contact" className="text-brand hover:underline">Contact Us</a> page. We
          acknowledge data requests within 2 business days.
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

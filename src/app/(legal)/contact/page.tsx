export const metadata = { title: "Contact Us — Velolead" };

// ─────────────────────────────────────────────────────────────────────────────
// Razorpay will not activate a live account without a reachable Contact page
// carrying a real business name, phone number, email and support hours, and the
// DPDP Act expects a named grievance contact. Every value below is real — a
// made-up detail on a payments page is worse than an empty one.
//
// The address is deliberately ROAD-LEVEL: a real physical address (payment
// gateways reject a PO Box or a bare city), without the flat or building number.
// This is a sole proprietor's business, so the full address is a private home,
// and this page is public. The complete address is held by Razorpay through KYC
// and goes on invoices sent privately to paying customers.
//
// The two @velolead.in addresses are Namecheap email forwarders onto the
// owner's inbox, so they are genuinely reachable and not decoration.
// ─────────────────────────────────────────────────────────────────────────────
const BUSINESS = {
  legalName:   "Anurag Jha (sole proprietor, trading as Velolead)",
  address:     "48, HC Dutta Road, Sodepur, Kolkata, West Bengal, India",
  email:       "support@velolead.in",
  phone:       "+91 82408 54370",
  hours:       "Monday to Saturday, 10:00 AM – 7:00 PM IST",
  grievance:   "Anurag Jha",
  grievanceEmail: "support@velolead.in",
  gstin:       "",                              // leave "" until GST registration is done
};

export default function ContactPage() {
  return (
    <article className="max-w-none space-y-5 text-sm leading-relaxed text-gray-700">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">Contact Us</h1>
        <p className="text-gray-400 mt-1">We reply to every message within 2 business days.</p>
      </div>

      <Section title="Support">
        <p>
          For anything about your account, billing, or a lead that did not get a
          response:{" "}
          <a href="mailto:support@velolead.in" className="text-brand hover:underline">
            support@velolead.in
          </a>
        </p>
        <p className="text-gray-500">Support hours: {BUSINESS.hours}</p>
      </Section>

      <Section title="Business details">
        <dl className="space-y-1">
          <Row label="Business name" value={BUSINESS.legalName} />
          <Row label="Address"       value={BUSINESS.address} />
          <Row label="Phone"         value={BUSINESS.phone} />
          <Row label="Email"         value={BUSINESS.email} />
          {BUSINESS.gstin ? <Row label="GSTIN" value={BUSINESS.gstin} /> : null}
        </dl>
      </Section>

      <Section title="Data &amp; privacy requests">
        <p>
          To ask what data we hold, correct it, or have it deleted, write to{" "}
          <a href={`mailto:${BUSINESS.grievanceEmail}`} className="text-brand hover:underline">
            {BUSINESS.grievanceEmail}
          </a>{" "}
          with the subject line &quot;Data request&quot;.
        </p>
        <p>
          <strong>Grievance Officer:</strong> {BUSINESS.grievance} — {BUSINESS.grievanceEmail}
        </p>
        <p className="text-gray-500">
          If you are a customer of a business that uses Velolead, please contact that
          business directly. They control your data; we only process it on their
          instructions. See our{" "}
          <a href="/privacy" className="text-brand hover:underline">Privacy Policy</a>.
        </p>
      </Section>
    </article>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-gray-500">{label}</dt>
      <dd className="text-ink">{value}</dd>
    </div>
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

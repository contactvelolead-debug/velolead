export const metadata = { title: "Shipping & Delivery Policy — Velolead" };

// NOTE: Practical starting template, not legal advice.
// Razorpay's activation checklist names a Shipping/Delivery policy alongside the
// other policy pages, and applies it to digital businesses too. Velolead ships
// nothing physical, so this page exists to say exactly that and to set honest
// expectations about when access is delivered — including the one delay that is
// not ours to control, Meta's approval of WhatsApp message templates.
export default function ShippingPage() {
  const updated = "19 September 2026";
  return (
    <article className="max-w-none space-y-5 text-sm leading-relaxed text-gray-700">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">Shipping &amp; Delivery Policy</h1>
        <p className="text-gray-400 mt-1">Last updated: {updated}</p>
      </div>

      <p>
        Velolead is software delivered entirely online. We do not sell or ship any physical
        product, so there are no shipping charges, no delivery address is needed, and
        nothing is ever sent to you by post or courier.
      </p>

      <Section title="1. When you get access">
        <ul className="list-disc pl-5 space-y-1">
          <li>Your account is available immediately after you sign up.</li>
          <li>If your account includes the 7-day free trial, it starts the moment the account is created.</li>
          <li>
            A paid plan activates within a few minutes of a successful payment. You will see
            it on the Billing page, and a payment receipt is sent to your email.
          </li>
        </ul>
      </Section>

      <Section title="2. WhatsApp setup">
        <p>
          To send messages from your own WhatsApp Business number, Meta must approve your
          message templates. This usually takes a few hours and occasionally up to a day or
          more. The approval is made by Meta, not by Velolead, so we cannot guarantee its
          timing. Your leads are still saved while approval is pending.
        </p>
      </Section>

      <Section title="3. If something does not arrive">
        <p>
          If your plan has not activated within 24 hours of a successful payment, or you
          cannot access your account, write to{" "}
          <a href="mailto:support@velolead.in" className="text-brand hover:underline">
            support@velolead.in
          </a>{" "}
          with your registered email and payment reference. Refunds are covered by our{" "}
          <a href="/refund" className="text-brand hover:underline">Refund &amp; Cancellation Policy</a>.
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

export const metadata = { title: "About Us — Velolead" };

// Razorpay's activation checklist for Indian websites names an About Us page
// alongside Terms, Privacy, Contact, Pricing and Refunds. Every claim here is
// something the product actually does today — no customer counts, no team size,
// nothing a reviewer or a prospect could catch us inflating.
export default function AboutPage() {
  return (
    <article className="max-w-none space-y-5 text-sm leading-relaxed text-gray-700">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">About Velolead</h1>
        <p className="text-gray-400 mt-1">WhatsApp-first lead response for Indian businesses.</p>
      </div>

      <p>
        Most enquiries a small business receives go cold for one simple reason: nobody
        replies for hours. By the time the owner calls back, the customer has already
        spoken to someone else. Velolead exists to close that gap.
      </p>

      <Section title="What Velolead does">
        <ul className="list-disc pl-5 space-y-1">
          <li>Replies to every new enquiry on WhatsApp within a minute, day or night.</li>
          <li>Asks the business&apos;s own qualifying questions in Hindi, Hinglish or English.</li>
          <li>Sends the owner only the leads that are ready to buy, straight to their WhatsApp.</li>
          <li>Flags phone numbers that look invalid before anyone spends time calling them.</li>
        </ul>
        <p>
          It works with the places leads already come from: website forms, IndiaMART,
          Google Ads, and people who message the business on WhatsApp directly.
        </p>
      </Section>

      <Section title="Who it is for">
        <p>
          Small and medium businesses in India that receive enquiries online, and the
          digital agencies that manage leads for them.
        </p>
      </Section>

      <Section title="Who runs it">
        <p>
          Velolead is built and operated by Anurag Jha, a sole proprietor based in
          Kolkata, West Bengal, India.
        </p>
      </Section>

      <Section title="Get in touch">
        <p>
          Write to{" "}
          <a href="mailto:support@velolead.in" className="text-brand hover:underline">
            support@velolead.in
          </a>{" "}
          or see our <a href="/contact" className="text-brand hover:underline">Contact</a> page.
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

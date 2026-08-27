/**
 * /leads/new — manually add a lead.
 * Logic unchanged. Restyled with foundation components.
 */
import Link from "next/link";
import { addLeadManually } from "./actions";
import { Card, FormField, Input, Textarea, Button } from "@/components/ui";

export default function NewLeadPage({
  searchParams,
}: {
  searchParams?: { error?: string };
}) {
  const contactError =
    searchParams?.error === "contact_required"
      ? "Please fill in at least one contact field — phone or email."
      : null;

  return (
    <div className="space-y-4">
      {/* Back */}
      <Link
        href="/leads"
        className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink transition-colors"
      >
        ← All leads
      </Link>

      <Card className="space-y-5">
        {/* Header */}
        <div>
          <h1 className="text-xl font-bold text-ink">Add lead manually</h1>
          <p className="mt-1 text-sm text-gray-500">
            Goes through the same pipeline — AI qualifying message sent automatically.
          </p>
        </div>

        {/* Contact error */}
        {contactError && (
          <div className="flex gap-2.5 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
            <span className="shrink-0">⚠</span>
            <span>{contactError}</span>
          </div>
        )}

        {/* Form */}
        <form action={addLeadManually} className="space-y-4">
          <FormField label="Name" htmlFor="name">
            <Input
              id="name"
              name="name"
              placeholder="Arjun Mehta"
              autoComplete="name"
            />
          </FormField>

          <FormField
            label="Phone"
            htmlFor="phone"
            hint="Required for WhatsApp / SMS auto-response"
          >
            <Input
              id="phone"
              name="phone"
              type="tel"
              placeholder="+91 98765 43210"
              autoComplete="tel"
            />
          </FormField>

          <FormField label="Email" htmlFor="email">
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="arjun@example.com"
              autoComplete="email"
            />
          </FormField>

          <FormField
            label="Enquiry / Notes"
            htmlFor="message"
            hint="What did they ask for? Paste their message or a short note — the AI reads this to work out what they need."
          >
            <Textarea
              id="message"
              name="message"
              rows={3}
              placeholder="2BHK in Gurgaon, budget ₹80L, ready possession..."
            />
          </FormField>

          <Button type="submit" variant="primary" size="lg" className="w-full">
            Add lead + trigger auto-response
          </Button>
        </form>
      </Card>
    </div>
  );
}

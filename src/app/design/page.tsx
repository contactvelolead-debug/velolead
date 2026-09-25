/**
 * /design — throwaway component gallery.
 * Shows every UI component and variant so designers/devs can verify the system.
 * No auth — so it is HIDDEN in production (returns 404) to avoid exposing an
 * unauthenticated page on the live domain.
 */
import { BRAND, BRAND_DARK, BRAND_LIGHT, BRAND_WASH } from "@/lib/brandColors";
import { notFound } from "next/navigation";
import {
  Card, Badge, Button, ChatBubble, PageHeader,
  Table, FormField, Input, Textarea, Select, Toggle,
  StatCard, EmptyState, Skeleton, SkeletonCard, SkeletonStatStrip,
  ErrorState, CopyField,
} from "@/components/ui";

// ── Demo sections wrapper ──────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-12">
      <h2 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-4 pb-2 border-b border-border">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      {label && <p className="text-xs text-gray-400 mb-2 font-mono">{label}</p>}
      <div className="flex flex-wrap gap-3 items-start">{children}</div>
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function DesignPage() {
  // Never expose the unauthenticated component gallery on the live site.
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <div className="min-h-screen bg-canvas font-sans">
      <div className="max-w-3xl mx-auto px-4 py-10">

        {/* ── Title ──────────────────────────────────────────────────────── */}
        <div className="mb-10">
          <h1 className="text-2xl font-extrabold text-ink mb-1">Velolead Design System</h1>
          <p className="text-sm text-gray-500">
            Every component and variant — for verification before applying to real pages.
            Route: <code className="text-xs">/design</code>
          </p>
        </div>

        {/* ── Tokens ─────────────────────────────────────────────────────── */}
        <Section title="Design tokens — colour">
          <Row label="Brand">
            <Swatch color={BRAND}       label="brand (violet)" />
            <Swatch color={BRAND_DARK}  label="brand-dark" />
            <Swatch color={BRAND_LIGHT} label="brand-light" />
            <Swatch color={BRAND_WASH}  label="brand-wash" />
          </Row>
          <Row label="Surface">
            <Swatch color="#F7F8FA" label="canvas (bg)" border />
            <Swatch color="#FFFFFF" label="white (card)" border />
            <Swatch color="#E5E7EB" label="border" border />
            <Swatch color="#1A1A1A" label="ink (text)" />
          </Row>
          <Row label="Score">
            <Swatch color="#DC2626" label="hot" />
            <Swatch color="#D97706" label="warm" />
            <Swatch color="#6B7280" label="cold" />
            <Swatch color="#2563EB" label="new" />
          </Row>
          <Row label="Reachability">
            <Swatch color="#16A34A" label="valid" />
            <Swatch color="#D97706" label="suspect" />
          </Row>
        </Section>

        {/* ── Badge ──────────────────────────────────────────────────────── */}
        <Section title="Badge">
          <Row label="Score">
            <Badge variant="hot">🔥 HOT</Badge>
            <Badge variant="warm">🌤 WARM</Badge>
            <Badge variant="cold">❄ COLD</Badge>
            <Badge variant="new">NEW</Badge>
          </Row>
          <Row label="Reachability">
            <Badge variant="valid">✓ Reachable</Badge>
            <Badge variant="suspect">⚠ Suspect</Badge>
            <Badge variant="unknown">? Unknown</Badge>
          </Row>
          <Row label="Billing status">
            <Badge variant="active">Active</Badge>
            <Badge variant="pending-pay">Payment pending</Badge>
            <Badge variant="halted">Payment failed</Badge>
            <Badge variant="cancelled">Cancelled</Badge>
          </Row>
          <Row label="Generic">
            <Badge variant="neutral">Neutral</Badge>
            <Badge icon="📊">With icon</Badge>
          </Row>
        </Section>

        {/* ── Button ─────────────────────────────────────────────────────── */}
        <Section title="Button">
          <Row label="Variants">
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="danger">Danger</Button>
            <Button variant="ghost">Ghost</Button>
          </Row>
          <Row label="Sizes">
            <Button size="sm">Small</Button>
            <Button size="md">Medium (default)</Button>
            <Button size="lg">Large</Button>
          </Row>
          <Row label="States">
            <Button loading>Loading</Button>
            <Button disabled>Disabled</Button>
            <Button icon="📞">With icon</Button>
          </Row>
        </Section>

        {/* ── StatCard ───────────────────────────────────────────────────── */}
        <Section title="StatCard">
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Leads today"   value="24"  sub="+8 vs yesterday" trend="up" />
            <StatCard label="Avg response"  value="38s" sub="—2s from last week" trend="up" />
            <StatCard label="Converted"     value="3"   sub="—1 vs last week" trend="down" />
          </div>
        </Section>

        {/* ── Card ───────────────────────────────────────────────────────── */}
        <Section title="Card">
          <Row label="Padding variants">
            <Card padding="sm" className="text-sm text-gray-500">sm padding</Card>
            <Card padding="md" className="text-sm text-gray-500">md padding (default)</Card>
            <Card padding="lg" className="text-sm text-gray-500">lg padding</Card>
          </Row>
          <Row label="With content">
            <Card className="w-full space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-semibold text-ink">Rahul Sharma</p>
                  <p className="text-sm text-gray-400">+91 98765 43210 · 4 min ago</p>
                </div>
                <Badge variant="hot">🔥 HOT</Badge>
              </div>
              <p className="text-sm text-gray-600 line-clamp-2">
                "Looking for 3BHK in Bandra, budget around ₹2.5Cr, ready to move immediately."
              </p>
              <Button variant="primary" size="md" className="w-full" icon="📞">
                Call Rahul
              </Button>
            </Card>
          </Row>
        </Section>

        {/* ── PageHeader ─────────────────────────────────────────────────── */}
        <Section title="PageHeader">
          <div className="space-y-6">
            <Card>
              <PageHeader title="Leads" subtitle="Your incoming prospects" />
              <p className="text-sm text-gray-400">↑ PageHeader without action</p>
            </Card>
            <Card>
              <PageHeader
                title="Analytics"
                subtitle="June 2026"
                action={<Button size="sm" variant="secondary">Export PDF</Button>}
              />
              <p className="text-sm text-gray-400">↑ PageHeader with action button</p>
            </Card>
          </div>
        </Section>

        {/* ── Chat bubbles ───────────────────────────────────────────────── */}
        <Section title="ChatBubble">
          <Card className="space-y-3">
            <ChatBubble
              direction="outbound"
              body="Namaste Rahul ji! Aapki property enquiry ke liye shukriya. Kya aap 3BHK ready possession mein dhundh rahe hain?"
              channel="whatsapp"
              time="10:02 AM"
            />
            <ChatBubble
              direction="inbound"
              body="Haan, Bandra West prefer karta hoon. Budget 2.5Cr hai."
              channel="whatsapp"
              time="10:05 AM"
            />
            <ChatBubble
              direction="outbound"
              body="Great! Humare paas 2 options hain. Main aapko details bhej raha hoon."
              channel="whatsapp"
              time="10:06 AM"
            />
            <ChatBubble
              direction="inbound"
              body="Thank you. Please share floor plan bhi."
              channel="whatsapp"
              time="10:08 AM"
            />
          </Card>
        </Section>

        {/* ── Form elements ──────────────────────────────────────────────── */}
        <Section title="FormField · Input · Textarea · Select · Toggle">
          <Card className="space-y-5">
            <FormField label="Organisation name" required htmlFor="org-name">
              <Input id="org-name" placeholder="e.g. Sharma Realty" />
            </FormField>

            <FormField
              label="Email"
              hint="Used for lead alert emails"
              htmlFor="email-demo"
            >
              <Input id="email-demo" type="email" placeholder="you@company.com" />
            </FormField>

            <FormField
              label="Phone"
              error="Please enter a valid 10-digit mobile number"
              htmlFor="phone-demo"
            >
              <Input id="phone-demo" type="tel" placeholder="+91 98765 43210" error />
            </FormField>

            <FormField label="Language" htmlFor="lang-demo">
              <Select id="lang-demo" defaultValue="HINGLISH">
                <option value="HINGLISH">Hinglish (default)</option>
                <option value="HI">Hindi</option>
                <option value="EN">English</option>
              </Select>
            </FormField>

            <FormField label="Notes" hint="Optional context for the rep">
              <Textarea rows={3} placeholder="Add any notes about this lead…" />
            </FormField>

            <div className="space-y-3 pt-1">
              <Toggle label="Follow-up reminders enabled" defaultChecked hint="Sends 3 reminders at 15 min, 1 hr, 1 day" />
              <Toggle label="WhatsApp owner alerts" />
              <Toggle label="Disabled toggle" disabled defaultChecked />
            </div>
          </Card>
        </Section>

        {/* ── Table ──────────────────────────────────────────────────────── */}
        <Section title="Table">
          <Table
            columns={[
              { key: "name",     label: "Rep" },
              { key: "leads",    label: "Leads", align: "right" },
              { key: "response", label: "Avg response", align: "right" },
              {
                key: "score",
                label: "Best",
                render: (row) => <Badge variant={row.score as "hot" | "warm" | "cold"}>{String(row.score).toUpperCase()}</Badge>,
              },
            ]}
            rows={[
              { name: "Priya Mehta",   leads: 18, response: "34s", score: "hot"  },
              { name: "Amit Kumar",    leads: 14, response: "41s", score: "warm" },
              { name: "Sneha Joshi",   leads: 9,  response: "58s", score: "cold" },
            ]}
          />
        </Section>

        <Section title="Table — empty state">
          <Table
            columns={[
              { key: "name",  label: "Name"   },
              { key: "leads", label: "Leads"  },
            ]}
            rows={[]}
            emptyIcon="👥"
            emptyLabel="No team members yet. Invite someone to get started."
          />
        </Section>

        {/* ── CopyField ──────────────────────────────────────────────────── */}
        <Section title="CopyField">
          <div className="space-y-3">
            <CopyField value="3f9a2b1c-4d5e-6f7g-8h9i-0j1k2l3m4n5o" />
            <CopyField
              value="https://velolead.in/api/webhooks/inbound/3f9a2b1c-4d5e"
              display="https://velolead.in/api/webhooks/inbound/3f9a2b1c-4d5e"
              mono={false}
            />
          </div>
        </Section>

        {/* ── Empty state ────────────────────────────────────────────────── */}
        <Section title="EmptyState">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card padding="none">
              <EmptyState
                icon="📭"
                title="No leads yet"
                description="Connect your Facebook page or add a lead manually to get started."
                action={<Button size="sm">+ Add lead</Button>}
              />
            </Card>
            <Card padding="none">
              <EmptyState
                icon="📊"
                title="No data this month"
                description="Stats appear once your first lead arrives."
              />
            </Card>
          </div>
        </Section>

        {/* ── Skeletons ──────────────────────────────────────────────────── */}
        <Section title="Skeleton — loading states">
          <div className="space-y-4">
            <SkeletonStatStrip count={3} />
            <div className="grid sm:grid-cols-2 gap-4">
              <SkeletonCard />
              <SkeletonCard />
            </div>
          </div>
        </Section>

        {/* ── Error state ────────────────────────────────────────────────── */}
        <Section title="ErrorState">
          <Card padding="none">
            <ErrorState
              title="Could not load leads"
              description="Check your connection and try again. If the issue persists, contact support."
              onRetry={() => alert("retry")}
            />
          </Card>
        </Section>

      </div>
    </div>
  );
}

// ── Local helpers ──────────────────────────────────────────────────────────────

function Swatch({
  color,
  label,
  border,
}: {
  color: string;
  label: string;
  border?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div
        className="w-12 h-12 rounded-xl"
        style={{ background: color, border: border ? "1px solid #D1D5DB" : undefined }}
      />
      <span className="text-[11px] text-gray-500 text-center font-mono leading-tight">
        {label}
        <br />
        {color}
      </span>
    </div>
  );
}

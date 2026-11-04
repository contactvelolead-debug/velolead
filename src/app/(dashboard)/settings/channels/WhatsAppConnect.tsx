"use client";

import { useState, useTransition } from "react";
import { Card, Badge, FormField, Input, Button, CopyField } from "@/components/ui";
import {
  connectWhatsApp,
  disconnectWhatsApp,
  startGupshupOnboarding,
  finishGupshupOnboarding,
  refreshGupshupTemplateStatus,
  confirmSelfManagedTemplates,
} from "./actions";
import {
  DEFAULT_TEMPLATES, CORE_TEMPLATE_KEYS, BOOKING_TEMPLATE_KEYS,
} from "@/messaging/whatsapp/defaultTemplates";

export interface WaStatus {
  phoneNumberId:      string;
  displayPhoneNumber: string | null;
  wabaId:             string | null;
  mode:               string; // "cloud_api" | "coexistence"
  templateLanguage:   string;
  templates:          { leadReply?: string; followUp?: string; ownerAlert?: string } | null;
  status:             string;
  connectedAt:        string; // ISO
  provider?:          string;          // "meta_cloud" | "gupshup"
  /** Partner-provisioned Gupshup orgs only: "pending" | "approved" | "rejected".
   *  null for meta_cloud AND for manually-connected Gupshup (own templates). */
  templateStatus?:    string | null;
  gupshupAppName?:      string | null;  // non-secret; prefills the edit form
  gupshupSourceNumber?: string | null;  // non-secret; prefills the edit form
}

type View = "status" | "warning" | "form";

const MODE_LABELS: Record<string, string> = {
  cloud_api:    "New Cloud API number",
  coexistence:  "Coexistence number",
};

export function WhatsAppConnect({
  connected,
  isAdmin,
  gupshupAvailable = false,
  metaCloudAvailable = false,
  targetOrgId,
  inboundCallbackUrl,
}: {
  connected:        WaStatus | null;
  isAdmin:          boolean;
  gupshupAvailable?: boolean; // true when partner 1-click signup is configured server-side
  /** True when META_APP_SECRET is set. Without it every Meta webhook fails its
   *  signature check, so a Meta Cloud number could send but never hear a reply. */
  metaCloudAvailable?: boolean;
  /** Set when an agency is configuring one of ITS client businesses. Undefined
   *  on a customer's own settings page — the server re-verifies either way. */
  targetOrgId?:     string;
  /** This org's OWN Gupshup callback URL. Carries the per-org ingestKey, so it is
   *  safe to show to this owner and useless to anyone else. */
  inboundCallbackUrl?: string;
}) {
  const [view, setView] = useState<View>("status");
  // Which route opened the form. Step 2 of the guided flow says "paste your app
  // name and API key" — that is Gupshup. It used to land on a form defaulted to
  // Meta Cloud API, asking for a Phone Number ID and an EAAG… token, neither of
  // which Gupshup ever gives you. The promise and the form disagreed.
  const [formProvider, setFormProvider] = useState<"meta_cloud" | "gupshup">("meta_cloud");

  // The warning explains the two Meta number types, so it only belongs on that route.
  const openManualForm = () => {
    const isMeta = connected ? connected.provider !== "gupshup" : metaCloudAvailable;
    if (!connected) setFormProvider(isMeta ? "meta_cloud" : "gupshup");
    setView(isMeta ? "warning" : "form");
  };

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xl" aria-hidden>💬</span>
          <p className="font-semibold text-sm text-ink">Your WhatsApp number</p>
        </div>
        <Badge variant={connected ? "active" : "unknown"}>
          {connected ? "Connected" : "Not connected"}
        </Badge>
      </div>

      <p className="text-xs text-gray-500 leading-relaxed">
        Connect your own WhatsApp Business number so your leads are messaged <strong>from you</strong>,
        not a shared Velolead number. Your access token is encrypted before it is stored.
      </p>

      {/* ── STATUS view ──────────────────────────────────────────────────── */}
      {view === "status" && (
        connected ? (
          <ConnectedDetails
            connected={connected}
            isAdmin={isAdmin}
            targetOrgId={targetOrgId}
            onEdit={openManualForm}
          />
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-gray-500">No WhatsApp number connected for this organisation yet.</p>
            {!isAdmin ? (
              <p className="text-xs text-gray-400 italic">Only an admin can connect WhatsApp.</p>
            ) : gupshupAvailable ? (
              <OneClickConnect targetOrgId={targetOrgId} onManual={openManualForm} />
            ) : (
              <GuidedConnect
                onEnterDetails={() => { setFormProvider("gupshup"); setView("form"); }}
                onAdvanced={()     => { setFormProvider("meta_cloud"); setView("warning"); }}
                showMetaCloud={metaCloudAvailable}
              />
            )}
          </div>
        )
      )}

      {/* ── PRE-CONNECT WARNING view ─────────────────────────────────────── */}
      {view === "warning" && (
        <WarningStep onContinue={() => setView("form")} onCancel={() => setView("status")} />
      )}

      {/* ── Finish-setup checklist ───────────────────────────────────────────
          A connected Gupshup number is not a working one. Two things still have
          to happen inside the customer's own Gupshup account, and BOTH were
          silently missing before: the callback URL (without it every reply is
          lost) and the message templates (without them no form lead is ever
          contacted). They stay on screen until the owner confirms. */}
      {view === "status" && connected?.provider === "gupshup" && !connected.templateStatus && isAdmin && (
        <FinishSetup
          inboundCallbackUrl={inboundCallbackUrl}
          targetOrgId={targetOrgId}
        />
      )}

      {/* The callback URL stays visible for ever, not just until the templates
          are confirmed. The checklist above disappears the moment the owner
          presses "I have created all three templates" — and it took the URL with
          it. Someone who confirmed the templates but never pasted the URL then
          had NO screen anywhere telling them: replies simply never arrived, with
          nothing to see. It is also the first thing to re-check when replies stop,
          and the one field a customer will be asked for by support. */}
      {view === "status" && connected?.provider === "gupshup" && connected.templateStatus && inboundCallbackUrl && (
        <div className="border border-border rounded-xl p-4 space-y-2">
          <p className="text-sm font-semibold text-ink">Your callback URL</p>
          <p className="text-xs text-gray-500 leading-relaxed">
            This must be set in Gupshup &rarr; your app &rarr; Webhooks. It is how a customer&rsquo;s
            reply reaches you; if replies ever stop arriving, check this first.
          </p>
          <CopyField value={inboundCallbackUrl} />
        </div>
      )}

      {/* ── FORM view ────────────────────────────────────────────────────── */}
      {view === "form" && (
        <ConnectForm
          connected={connected}
          defaultProvider={formProvider}
          metaCloudAvailable={metaCloudAvailable}
          targetOrgId={targetOrgId}
          inboundCallbackUrl={inboundCallbackUrl}
          onDone={() => setView("status")}
          onCancel={() => setView("status")}
        />
      )}
    </Card>
  );
}

// Gupshup's own dashboard — the page carrying "Create App" and "Begin Go Live".
// If Gupshup ever moves it, this is the ONLY place to change.
//
// It moved. www.gupshup.io/whatsapp/dashboard now 301s to www.gupshup.ai, whose
// /whatsapp/dashboard is a MARKETING page — "Smart automated customer support",
// no login, no app creation. So step 1 of the guided connect sent every customer
// to a sales page and left them hunting for a signup that was not there. The
// apps. host is where gupshup.ai's own "Set up WhatsApp account" button points,
// and it answers 200 directly with no redirect.
const GUPSHUP_DASHBOARD_URL = "https://apps.gupshup.io/whatsapp/dashboard";

// ── Guided two-step connect (no partner account needed) ───────────────────────
//
// This is the path every customer takes until the Gupshup Partner account and
// Meta's Tech Provider Program are approved — which takes weeks and must not
// hold the product back. The customer does BOTH steps themselves; nobody here
// touches their account, whether they have one business or sixty.
//
// Step 1 sends them to Gupshup's own self-serve signup, which goes live in under
// 24 hours and carries a 30-day unverified trial, so Meta's business
// verification runs in the background instead of blocking them.
// Step 2 is the same form as before, reframed as "paste what Gupshup gave you"
// rather than a wall of API fields.
function GuidedConnect({
  onEnterDetails,
  onAdvanced,
  showMetaCloud,
}: {
  onEnterDetails: () => void;
  onAdvanced: () => void;
  showMetaCloud: boolean;
}) {
  const [visited, setVisited] = useState(false);

  return (
    <div className="space-y-4">
      {/* Said BEFORE the button, not after. Whoever clicks through is about to be
          asked for a payment method by Gupshup, and finding that out on their
          site — with no warning from us — reads as a hidden charge. It is not
          hidden, it is just not ours to take. */}
      <div className="border border-border bg-canvas rounded-xl p-4 space-y-2">
        <p className="text-sm font-bold text-ink">Before you start — who charges you for what</p>
        <p className="text-xs text-gray-600 leading-relaxed">
          Gupshup will ask you to add a payment method. That is normal, and the money goes to them
          and Meta, not to us.
        </p>
        <ul className="text-xs text-gray-600 space-y-1.5 pt-0.5">
          <li>
            <b className="text-ink">Your Velolead plan</b> covers the AI that answers and qualifies
            every lead, the booking, the alerts and the dashboard.
          </li>
          <li>
            <b className="text-ink">Gupshup and Meta</b> charge for the WhatsApp messages
            themselves, billed to your own Gupshup wallet. Meta&rsquo;s published rate is about
            ₹0.14 a message including GST. When a lead messages you first, plain replies inside the
            next 24&nbsp;hours are free for the first 1,000 a month on each number, then charged;
            template messages are charged even then. Gupshup may add its own fee, so check their
            pricing when you sign up.
          </li>
          <li>
            <b className="text-ink">Roughly what to expect:</b> around ₹100–200 a month at 100
            leads, ₹300–600 at 300. It scales with how much you actually send.
          </li>
        </ul>
        <p className="text-xs text-gray-500 leading-relaxed pt-1">
          <b className="text-ink">We add no markup on any of it.</b> The account is yours, so the
          number, the message history and the rates stay yours — and if you ever leave Velolead,
          your WhatsApp number does not go with us.
        </p>
      </div>

      {/* Said BEFORE the Gupshup button, for the same reason as the box above. The
          steps below used to say only "choose your business WhatsApp number", so an
          owner could delete a working number's account on Gupshup's say-so without
          ever being told what that costs them. */}
      <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-2">
        <p className="text-sm font-bold text-amber-900">Before you start — pick the right number</p>
        <p className="text-xs text-amber-800 leading-relaxed">
          On this route, Gupshup needs a number that is not active on the WhatsApp or WhatsApp
          Business app.
        </p>
        <ul className="text-xs text-amber-800 space-y-1.5 pt-0.5">
          <li>
            <b>Recommended: a separate number just for leads,</b> such as a new SIM or a landline.
            Your current number and chats stay exactly as they are.
          </li>
          <li>
            <b>Using your current number</b> means deleting its WhatsApp account from the app first.
            That erases its chat history and removes it from its WhatsApp groups, and you should
            plan on the number staying off the app. Back up your chats first.
          </li>
          <li>
            <b>Already on another WhatsApp API provider?</b> Nothing to delete. Choose &ldquo;Migrate
            existing phone number&rdquo; in Gupshup.
          </li>
        </ul>
      </div>

      <div>
        <p className="text-sm font-bold text-ink">Three steps, in this order</p>
        <p className="text-xs text-gray-500 mt-0.5 mb-3 leading-relaxed">
          Not three choices — you do all three. Details move between Gupshup and Velolead
          and back, so each step needs something the one before it produced.
        </p>
        <Step
          n={1}
          title="Create your WhatsApp app"
          where="On Gupshup's website"
          done={visited}
          body="Sign up (free), add the number you picked above, and complete the short verification. Gupshup will ask for a payment method for the message charges above. Most numbers go live the same day."
        >
          <a
            href={GUPSHUP_DASHBOARD_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setVisited(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-brand hover:bg-brand-dark text-white text-sm font-bold rounded-lg transition-colors"
          >
            Open Gupshup ↗
          </a>
        </Step>

        <Step
          n={2}
          title="Paste your app name and API key"
          where="Here, in Velolead"
          body="Gupshup shows both once your app is created. We store the key encrypted and never display it again."
        >
          <Button variant={visited ? "primary" : "secondary"} onClick={onEnterDetails}>
            Paste them here
          </Button>
        </Step>

        <Step
          n={3}
          title="Add your callback URL and three message templates"
          where="Copy from Velolead → paste into Gupshup"
          body="Once your number is connected we show you the exact URL to paste and the three templates to create, each with a copy button. About five minutes, once."
          last
        />
      </div>

      <div className="px-4 py-3 bg-canvas border border-border rounded-xl">
        <p className="text-sm font-semibold text-ink flex items-center gap-2">
          One-click connect
          <span className="px-2 py-0.5 rounded-md bg-brand/10 text-brand text-[10px] font-bold uppercase tracking-wider">
            Coming soon
          </span>
        </p>
        <p className="text-xs text-gray-500 mt-1 leading-relaxed">
          We are completing Meta&rsquo;s Tech Provider approval. Once it lands, steps 1 and 2 collapse
          into a single button and this page will switch over on its own — nothing for you to redo.
        </p>
      </div>

      {/* The only real ALTERNATIVE on this page. It sat directly under three
          numbered steps and a "coming soon" box, so the whole screen read as a
          menu of options — the founder read it that way himself. */}
      {showMetaCloud && (
        <div className="pt-1">
          <p className="text-xs text-gray-500">
            <b className="text-ink">Different route:</b> already have your own Meta Cloud API
            number? Then you skip all three steps above.
          </p>
          <button
            type="button"
            onClick={onAdvanced}
            className="text-xs text-gray-500 hover:text-ink underline underline-offset-2 mt-1"
          >
            Connect a Meta Cloud API number instead
          </button>
        </div>
      )}
    </div>
  );
}

function Step({
  n, title, where, body, done, children, last,
}: {
  n: number;
  title: string;
  /** Which SITE this step happens on. Without it the three read as three choices. */
  where: string;
  body: string;
  done?: boolean;
  children?: React.ReactNode;
  last?: boolean;
}) {
  return (
    <div className="flex gap-3">
      {/* The number, and a line joining it to the next one — the cheapest way to
          say "these happen in order" rather than "pick one of these". */}
      <div className="shrink-0 flex flex-col items-center">
        <div
          className={
            "w-7 h-7 rounded-full grid place-items-center text-xs font-bold " +
            (done ? "bg-valid text-white" : "bg-brand/10 text-brand")
          }
          aria-hidden
        >
          {done ? "✓" : n}
        </div>
        {!last && <div className="w-px flex-1 bg-border mt-1" aria-hidden />}
      </div>
      <div className="min-w-0 space-y-1.5 pb-4">
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">{where}</p>
        <p className="text-xs text-gray-500 leading-relaxed">{body}</p>
        {children}
      </div>
    </div>
  );
}

// ── 1-click embedded signup (Gupshup partner) ─────────────────────────────────

function OneClickConnect({ onManual, targetOrgId }: { onManual: () => void; targetOrgId?: string }) {
  const [isPending, start] = useTransition();
  const [opened, setOpened] = useState(false);
  const [error, setError]   = useState<string | null>(null);

  function handleStart() {
    setError(null);
    start(async () => {
      const r = await startGupshupOnboarding(targetOrgId);
      if (r.error || !r.url) { setError(r.error ?? "Could not start signup."); return; }
      // Open Gupshup's embedded signup. The owner logs into Facebook + picks their
      // WhatsApp number here; nothing sensitive passes through the browser.
      window.open(r.url, "gupshup-signup", "width=600,height=820,noopener");
      setOpened(true);
    });
  }

  function handleFinish() {
    setError(null);
    start(async () => {
      const r = await finishGupshupOnboarding(targetOrgId);
      if (r.error) { setError(r.error); return; }
      window.location.reload(); // server re-reads the now-connected account
    });
  }

  return (
    <div className="space-y-3">
      <div className="px-3 py-2 bg-brand/5 border border-brand/20 rounded-lg text-xs text-gray-600 leading-relaxed">
        Connect in a few clicks — sign in with Facebook and pick your WhatsApp number.
        We handle the rest (number, templates, inbound replies). No tokens to copy.
      </div>

      {!opened ? (
        <Button variant="primary" onClick={handleStart} loading={isPending}>
          Connect WhatsApp (1-click)
        </Button>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-gray-600">
            Finish the WhatsApp signup in the popup, then verify:
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <Button variant="primary" onClick={handleFinish} loading={isPending}>
              I’ve finished — verify
            </Button>
            <Button variant="ghost" size="sm" onClick={handleStart} disabled={isPending}>
              Re-open signup
            </Button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onManual}
        disabled={isPending}
        className="text-xs text-gray-400 hover:text-gray-600 underline underline-offset-2 disabled:opacity-50"
      >
        Advanced / connect manually
      </button>

      {error && <p className="text-sm text-hot">{error}</p>}
    </div>
  );
}

// ── Connected details + disconnect ────────────────────────────────────────────

function ConnectedDetails({
  connected,
  isAdmin,
  onEdit,
  targetOrgId,
}: {
  connected: WaStatus;
  isAdmin:   boolean;
  onEdit:    () => void;
  targetOrgId?: string;
}) {
  const [isPending, start] = useTransition();
  const [error, setError]  = useState<string | null>(null);

  function handleDisconnect() {
    if (!confirm("Disconnect this WhatsApp number? Leads will fall back to the system number (or SMS/email) until you reconnect.")) return;
    setError(null);
    start(async () => {
      const r = await disconnectWhatsApp(targetOrgId);
      if (r.error) setError(r.error);
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Detail label="Number leads see"  value={connected.displayPhoneNumber || "—"} />
        <Detail
          label={connected.provider === "gupshup" ? "Gupshup app" : "Phone Number ID"}
          value={connected.gupshupAppName || connected.phoneNumberId}
        />
        <Detail label="Sending via"       value={connected.provider === "gupshup" ? "Gupshup" : "Meta Cloud API"} />
        <Detail label="Template language" value={connected.templateLanguage} />
        {connected.provider !== "gupshup" && (
          <Detail label="Mode" value={MODE_LABELS[connected.mode] ?? connected.mode} />
        )}
        {connected.wabaId && <Detail label="WABA ID" value={connected.wabaId} />}
      </div>

      <div className="px-3 py-2 bg-green-50 border border-green-200 rounded-lg text-xs text-green-700">
        ✓ Leads for this organisation are messaged from <strong>{connected.displayPhoneNumber || connected.phoneNumberId}</strong>.
      </div>

      {/* Only PARTNER-provisioned Gupshup orgs have a template approval state we can
          poll. A manually-connected org owns its templates, so showing "pending"
          there would be wrong AND its Refresh button would fail (no partner creds). */}
      {connected.provider === "gupshup" && connected.templateStatus && (
        <TemplateStatus status={connected.templateStatus} isAdmin={isAdmin} targetOrgId={targetOrgId} />
      )}

      {isAdmin && (
        <div className="flex items-center gap-3 flex-wrap">
          <Button variant="secondary" size="sm" onClick={onEdit} disabled={isPending}>Update credentials</Button>
          <button
            type="button"
            onClick={handleDisconnect}
            disabled={isPending}
            className="px-2.5 py-1.5 text-xs font-bold text-hot bg-red-50 hover:bg-red-100 rounded-md transition-colors disabled:opacity-50"
          >
            {isPending ? "Disconnecting…" : "Disconnect"}
          </button>
          {error && <p className="text-sm text-hot">{error}</p>}
        </div>
      )}
    </div>
  );
}

// ── Gupshup template approval status + refresh ───────────────────────────────

function TemplateStatus({ status, isAdmin, targetOrgId }: { status: string; isAdmin: boolean; targetOrgId?: string }) {
  const [isPending, start] = useTransition();
  const [current, setCurrent] = useState(status);
  const [error, setError]     = useState<string | null>(null);

  const s = current.toLowerCase();
  const meta =
    s === "approved"
      ? { label: "Approved", cls: "bg-green-50 border-green-200 text-green-700", icon: "✓" }
      : s === "rejected"
      ? { label: "Rejected — retry", cls: "bg-red-50 border-red-200 text-hot", icon: "✕" }
      : { label: "Pending approval", cls: "bg-amber-50 border-amber-200 text-amber-800", icon: "⏳" };

  function handleRefresh() {
    setError(null);
    start(async () => {
      const r = await refreshGupshupTemplateStatus(targetOrgId);
      if (r.error) { setError(r.error); return; }
      if (r.status) setCurrent(r.status);
    });
  }

  return (
    <div className={`px-3 py-2 border rounded-lg text-xs flex items-center justify-between gap-3 ${meta.cls}`}>
      <span>
        {meta.icon} Templates: <strong>{meta.label}</strong>
        {s !== "approved" && <span className="block opacity-80">Auto-replies start once WhatsApp approves your templates (usually minutes).</span>}
      </span>
      {isAdmin && s !== "approved" && (
        <button
          type="button"
          onClick={handleRefresh}
          disabled={isPending}
          className="shrink-0 px-2 py-1 font-bold rounded-md bg-white/60 hover:bg-white transition-colors disabled:opacity-50"
        >
          {isPending ? "Checking…" : "Refresh"}
        </button>
      )}
      {error && <span className="text-hot">{error}</span>}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-0.5">{label}</p>
      <p className="text-sm text-ink break-all">{value}</p>
    </div>
  );
}

// ── Pre-connect warning / explainer ───────────────────────────────────────────

// Gupshup's template manager, inside the customer's own app.
const GUPSHUP_TEMPLATES_HINT = "Gupshup dashboard → your app → Templates → Create Template";

function FinishSetup({
  inboundCallbackUrl,
  targetOrgId,
}: {
  inboundCallbackUrl?: string;
  targetOrgId?: string;
}) {
  const [isPending, start] = useTransition();
  const [error, setError]  = useState<string | null>(null);
  const [urlDone, setUrlDone]     = useState(false);
  const [showTemplates, setShow]  = useState(false);

  // BOTH sets. The checklist used to show only the three core templates, so an
  // owner who followed it exactly still had no booking templates — and
  // bookingTemplatesApproved then kept appointment reminders switched off for
  // ever, silently, which is the no-show protection that booking exists for.
  // The booking two are marked optional rather than hidden: an org that never
  // uses booking should not be made to create them.
  const core    = DEFAULT_TEMPLATES.filter((t) => (CORE_TEMPLATE_KEYS as readonly string[]).includes(t.key));
  const booking = DEFAULT_TEMPLATES.filter((t) => (BOOKING_TEMPLATE_KEYS as readonly string[]).includes(t.key));

  function confirm() {
    setError(null);
    start(async () => {
      const r = await confirmSelfManagedTemplates(targetOrgId);
      if (r.error) setError(r.error);
    });
  }

  return (
    <div className="border border-amber-200 bg-amber-50/60 rounded-xl p-4 space-y-4">
      <div>
        <p className="text-sm font-bold text-amber-900">Two things left in your Gupshup account</p>
        <p className="text-xs text-amber-800/80 mt-0.5 leading-relaxed">
          Your number is connected. Until these are done, replies will not reach us and leads from a
          form or ad will not get a first message.
        </p>
      </div>

      {/* ── 1. Callback URL ─────────────────────────────────────────────── */}
      <Step
        n={3}
        done={urlDone}
        title="Paste this callback URL into Gupshup"
        where="Copy from here → paste into Gupshup"
        body="Gupshup dashboard → your app → Webhooks → Callback URL. This is how a customer's reply reaches you; without it every reply is lost."
      >
        {inboundCallbackUrl ? (
          <div className="space-y-2">
            <CopyField value={inboundCallbackUrl} />
            <button
              type="button"
              onClick={() => setUrlDone(true)}
              className="text-xs font-semibold text-brand hover:underline"
            >
              Done — I pasted it
            </button>
          </div>
        ) : (
          <p className="text-xs text-gray-500">Reload this page to see your URL.</p>
        )}
      </Step>

      {/* ── 2. Templates ────────────────────────────────────────────────── */}
      <Step
        n={4}
        title="Create these three message templates"
        where="In your Gupshup account"
        body={GUPSHUP_TEMPLATES_HINT + ". Use the exact names below — the app looks them up by name. Category: Utility."}
      >
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="text-xs font-semibold text-brand hover:underline"
        >
          {showTemplates ? "Hide the three templates" : "Show the three templates to copy"}
        </button>

        {showTemplates && (
          <div className="mt-2 space-y-3">
            {core.map((t) => (
              <div key={t.key} className="bg-white border border-border rounded-lg p-3 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                  Template name
                </p>
                <CopyField value={t.elementName} />
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 pt-1">
                  Message body
                </p>
                <CopyField value={t.content} />
              </div>
            ))}
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 pt-1">
              Only if you use appointment booking
            </p>
            {booking.map((t) => (
              <div key={t.key} className="bg-white border border-border rounded-lg p-3 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                  Template name
                </p>
                <CopyField value={t.elementName} />
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 pt-1">
                  Message body
                </p>
                <CopyField value={t.content} />
              </div>
            ))}
            <p className="text-xs text-gray-500 leading-relaxed">
              Each <code className="font-mono">{"{{1}}"}</code> is a blank the app fills in — the
              lead&rsquo;s name, their phone, the time. Leave them exactly as they are. Approval from
              Meta usually lands within a few hours. Skip the last two if you do not book
              appointments; everything else still works without them.
            </p>
          </div>
        )}
      </Step>

      {error && <p className="text-xs text-hot">{error}</p>}

      <div className="pt-1 border-t border-amber-200/70">
        <Button variant="primary" size="sm" onClick={confirm} disabled={isPending}>
          {isPending ? "Saving…" : "I have created all three templates"}
        </Button>
        <p className="text-[11px] text-amber-800/70 mt-1.5 leading-relaxed">
          We cannot check this for you — template access sits behind a partner account we do not have
          yet. If one is actually missing, the lead it affects will show the failure on its own page.
        </p>
      </div>
    </div>
  );
}

function WarningStep({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  return (
    <div className="space-y-4">
      <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900 leading-relaxed space-y-2">
        <p className="font-semibold">⚠ Read this before connecting — it decides which number your leads see.</p>
        <p>
          <strong>This is the number every lead will be messaged from.</strong> Your auto-replies,
          follow-ups, and the AI conversation all go out from this WhatsApp number, so pick the one
          your customers should recognise.
        </p>
        <p>
          <strong>“Already set up for coexistence”</strong> — your number already runs on both the
          WhatsApp Business app and the Cloud API, set up through a Meta Tech Provider or Solution
          Partner. You and Velolead both send from it. Velolead cannot start coexistence on a number
          for you yet.
        </p>
        <p>
          <strong>“New Cloud API number”</strong> — a fresh number dedicated to the WhatsApp Cloud API.
          Choose this if you want automation on a separate line and don’t mind leads seeing a new number.
        </p>
        <p className="text-xs">
          You’ll need your Phone Number ID and a WhatsApp access token from Meta’s WhatsApp API setup.
          The token is encrypted before being saved and is never shown again.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Button variant="primary" onClick={onContinue}>I understand — continue</Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Connect form ──────────────────────────────────────────────────────────────

function ConnectForm({
  connected,
  defaultProvider = "meta_cloud",
  metaCloudAvailable = false,
  onDone,
  onCancel,
  targetOrgId,
  inboundCallbackUrl,
}: {
  connected: WaStatus | null;
  /** Preselected by the route that opened this form. Ignored when editing an
   *  existing connection, where the stored provider is the only right answer. */
  defaultProvider?: "meta_cloud" | "gupshup";
  metaCloudAvailable?: boolean;
  onDone:    () => void;
  onCancel:  () => void;
  targetOrgId?: string;
  inboundCallbackUrl?: string;
}) {
  const isEdit = !!connected;
  const [provider, setProvider]             = useState<"meta_cloud" | "gupshup">(
    connected ? (connected.provider === "gupshup" ? "gupshup" : "meta_cloud") : defaultProvider,
  );
  const [phoneNumberId, setPhoneNumberId]   = useState(connected?.phoneNumberId ?? "");
  const [wabaId, setWabaId]                 = useState(connected?.wabaId ?? "");
  const [displayPhone, setDisplayPhone]     = useState(connected?.displayPhoneNumber ?? "");
  const [accessToken, setAccessToken]       = useState("");
  const [mode, setMode]                     = useState(connected?.mode ?? "cloud_api");
  const [templateLanguage, setTemplateLang] = useState(connected?.templateLanguage ?? "en");
  const [leadReply, setLeadReply]           = useState(connected?.templates?.leadReply ?? "");
  const [followUp, setFollowUp]             = useState(connected?.templates?.followUp ?? "");
  const [ownerAlert, setOwnerAlert]         = useState(connected?.templates?.ownerAlert ?? "");
  // Gupshup-only
  const [gsAppName, setGsAppName]           = useState(connected?.gupshupAppName ?? "");
  const [gsSourceNumber, setGsSourceNumber] = useState(connected?.gupshupSourceNumber ?? "");

  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  const isGupshup = provider === "gupshup";
  // A number already on Meta Cloud keeps its option, so editing it still works.
  const showMetaOption = metaCloudAvailable || (isEdit && connected?.provider !== "gupshup");
  // Switching provider on an existing connection needs a fresh credential — a Meta
  // token is not a Gupshup API key, so the server rejects reusing the stored one.
  const providerChanged = isEdit && (connected?.provider ?? "meta_cloud") !== provider;
  const tokenRequired   = !isEdit || providerChanged;

  const canSave = isGupshup
    ? Boolean(gsAppName.trim() && gsSourceNumber.trim() && (!tokenRequired || accessToken.trim()))
    : Boolean(phoneNumberId.trim() && (!tokenRequired || accessToken.trim()));

  function handleSave() {
    setError(null);
    start(async () => {
      const r = await connectWhatsApp({
        provider,
        phoneNumberId:       isGupshup ? undefined : phoneNumberId.trim(),
        gupshupAppName:      isGupshup ? gsAppName.trim() : undefined,
        gupshupSourceNumber: isGupshup ? gsSourceNumber.trim() : undefined,
        wabaId:              wabaId.trim() || undefined,
        displayPhoneNumber:  displayPhone.trim() || undefined,
        accessToken:         accessToken.trim() || undefined,
        mode,
        templateLanguage:    templateLanguage.trim() || undefined,
        templates: {
          leadReply:  leadReply.trim() || undefined,
          followUp:   followUp.trim() || undefined,
          ownerAlert: ownerAlert.trim() || undefined,
        },
      }, targetOrgId);
      if (r.error) { setError(r.error); return; }
      onDone();
    });
  }

  return (
    <div className="space-y-4">
      {/* ── Provider ────────────────────────────────────────────────────────── */}
      <fieldset className="space-y-2.5">
        <legend className="text-sm font-semibold text-ink mb-1">How is your WhatsApp set up?</legend>
        {([
          {
            v: "gupshup" as const,
            title: "I have a Gupshup account",
            desc: " — easiest. Sign up free at gupshup.io, onboard your number, paste your app name + API key here.",
          },
          {
            v: "meta_cloud" as const,
            title: "I use Meta WhatsApp Cloud API directly",
            desc: " — you manage your own Meta app, Phone Number ID and permanent token.",
          },
        ]).filter((p) => p.v === "gupshup" || showMetaOption).map((p) => (
          <label
            key={p.v}
            className="flex items-start gap-3 p-3 border border-border rounded-lg cursor-pointer hover:bg-canvas has-[:checked]:border-brand has-[:checked]:bg-brand/5 transition-colors"
          >
            <input
              type="radio"
              name="wa-provider"
              value={p.v}
              checked={provider === p.v}
              onChange={() => setProvider(p.v)}
              className="mt-0.5 w-4 h-4 accent-brand shrink-0"
            />
            <span className="text-sm">
              <strong className="text-ink">{p.title}</strong>
              <span className="text-gray-500">{p.desc}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {providerChanged && (
        <p className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
          You&apos;re switching provider — enter the credential for the new one. Your previous
          token can&apos;t be reused.
        </p>
      )}

      {/* Mode radio — Meta-specific concept (coexistence vs a fresh Cloud API number) */}
      {!isGupshup && (
        <fieldset className="space-y-2.5">
          <legend className="text-sm font-semibold text-ink mb-1">Which number is this?</legend>
          {(["coexistence", "cloud_api"] as const).map((m) => (
            <label
              key={m}
              className="flex items-start gap-3 p-3 border border-border rounded-lg cursor-pointer hover:bg-canvas has-[:checked]:border-brand has-[:checked]:bg-brand/5 transition-colors"
            >
              <input
                type="radio"
                name="wa-mode"
                value={m}
                checked={mode === m}
                onChange={() => setMode(m)}
                className="mt-0.5 w-4 h-4 accent-brand shrink-0"
              />
              <span className="text-sm">
                <strong className="text-ink">
                  {m === "coexistence" ? "Already set up for coexistence" : "New Cloud API number"}
                </strong>
                <span className="text-gray-500">
                  {m === "coexistence"
                    ? " — a Meta partner already connected this number to both the app and the Cloud API."
                    : " — a fresh number dedicated to automation."}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {/* Coexistence: the owner keeps answering from the WhatsApp Business app.
          We only see those replies (and pause the AI) if Meta sends the echoes. */}
      {!isGupshup && mode === "coexistence" && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 space-y-1.5">
          <p className="text-xs font-semibold text-blue-900">
            Replying from your phone? Turn on one more webhook field
          </p>
          <p className="text-xs text-blue-800 leading-relaxed">
            In Meta for Developers → your app → WhatsApp → Configuration → Webhook fields,
            subscribe to <code className="font-mono">smb_message_echoes</code> as well as{" "}
            <code className="font-mono">messages</code>. Then when you reply to a lead from the
            WhatsApp Business app, Velolead shows your message on that lead and pauses the AI
            there, so you and the AI never answer at the same time.
          </p>
        </div>
      )}

      {/* ── Identity fields ─────────────────────────────────────────────────── */}
      {isGupshup ? (
        <>
          <SetupGuide
            title="Where do I find these?"
            steps={[
              <>Sign in at <strong>gupshup.io</strong> → <strong>Dashboard</strong>.</>,
              <>Open your WhatsApp app (or create one and onboard your number first).</>,
              <>The <strong>App Name</strong> is the name shown at the top of that app. Copy it exactly — Gupshup sends this on every incoming message, and it is how we know the message is yours.</>,
              <>Click <strong>API Key</strong> (or Access&nbsp;Key) → <strong>Copy</strong>. This is your Gupshup API key below.</>,
              <>Your <strong>WhatsApp number</strong> is the number onboarded on that app — digits only, with country code, no <code>+</code>.</>,
            ]}
            footer="Meta must still approve your message templates; we show you those next. Check Gupshup's current pricing when you sign up."
          />
          {inboundCallbackUrl && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <p className="text-xs font-semibold text-amber-800">
                ⚠️ Also paste this into Gupshup → Webhooks → Callback URL
              </p>
              <p className="text-xs text-amber-700 leading-relaxed">
                Without it, messages you SEND will work but replies from your leads
                will never reach you — so nothing is ever qualified and you get no
                alerts. This link is unique to your business; don&apos;t share it.
              </p>
              <CopyField value={inboundCallbackUrl} mono />
            </div>
          )}

          {/* Gupshup has no documented echo of messages sent from a phone, so a
              phone reply is invisible to us — say so, and give the working path. */}
          <p className="text-xs text-gray-500 leading-relaxed">
            To talk to a lead yourself, reply from the lead&apos;s page in Velolead — that pauses
            the AI on that lead so you don&apos;t both answer. Replies typed elsewhere aren&apos;t
            seen by Velolead.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Gupshup App Name" htmlFor="gs-app" required hint="Exactly as shown in Gupshup (case-sensitive).">
              <Input id="gs-app" value={gsAppName} onChange={(e) => setGsAppName(e.target.value)} placeholder="MyBusinessWA" maxLength={80} />
            </FormField>
            <FormField label="Your WhatsApp number" htmlFor="gs-src" required hint="Digits with country code, no +. e.g. 919876543210">
              <Input id="gs-src" value={gsSourceNumber} onChange={(e) => setGsSourceNumber(e.target.value)} placeholder="919876543210" maxLength={20} inputMode="numeric" />
            </FormField>
          </div>
        </>
      ) : (
        <>
        <SetupGuide
          title="Where do I find these?"
          steps={[
            <>Go to <strong>developers.facebook.com</strong> → <strong>My Apps</strong> → open your app (create a <strong>Business</strong> app and add the <strong>WhatsApp</strong> product if you have none).</>,
            <>In the left menu open <strong>WhatsApp → API Setup</strong>.</>,
            <>In the <strong>&ldquo;Send and receive messages&rdquo;</strong> box, copy <strong>Phone number ID</strong>. It is a long number like <code>123456789012345</code> — <strong>not</strong> the phone number itself.</>,
            <>On the same box copy the <strong>access token</strong> (starts with <code>EAA…</code>) into the field below.</>,
            <>Still on that box, open the <strong>&ldquo;To&rdquo;</strong> dropdown → <strong>Manage phone number list</strong> → add the number you want to test with and verify the OTP.</>,
          ]}
          footer="A temporary token expires in 24 hours. For a number you keep, generate a permanent System User token in Meta Business Settings → System Users."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Phone Number ID" htmlFor="wa-pnid" required hint="A long number, not the phone number. Meta → WhatsApp → API Setup.">
            <Input id="wa-pnid" value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} placeholder="123456789012345" maxLength={60} />
          </FormField>
          <FormField label="Display phone number" htmlFor="wa-display" hint="The number leads will see (for your reference).">
            <Input id="wa-display" value={displayPhone} onChange={(e) => setDisplayPhone(e.target.value)} placeholder="+91 98765 43210" maxLength={40} />
          </FormField>
        </div>
        </>
      )}

      <FormField
        label={isGupshup ? "Gupshup API key" : "WhatsApp access token"}
        htmlFor="wa-token"
        required={tokenRequired}
        hint={
          tokenRequired
            ? "Encrypted before storage and never shown again."
            : "Leave blank to keep your current credential. It is encrypted before storage."
        }
      >
        <Input
          id="wa-token"
          type="password"
          value={accessToken}
          onChange={(e) => setAccessToken(e.target.value)}
          placeholder={tokenRequired ? (isGupshup ? "sk_…" : "EAAG…") : "•••••••• (unchanged)"}
          maxLength={4000}
          autoComplete="off"
        />
      </FormField>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormField label="WABA ID (optional)" htmlFor="wa-waba" hint="Your WhatsApp Business Account ID from Meta. Leave this blank unless Meta support asked you for it — nothing depends on it.">
          <Input id="wa-waba" value={wabaId} onChange={(e) => setWabaId(e.target.value)} placeholder="987654321098765" maxLength={60} />
        </FormField>
        <FormField label="Template language" htmlFor="wa-lang" hint="e.g. en, en_US, hi.">
          <Input id="wa-lang" value={templateLanguage} onChange={(e) => setTemplateLang(e.target.value)} placeholder="en" maxLength={20} />
        </FormField>
      </div>

      <fieldset className="space-y-3 border border-border rounded-lg p-3">
        <legend className="px-1 text-xs font-semibold text-gray-400 uppercase tracking-wide">
          Approved template {isGupshup ? "IDs" : "names"} (optional)
        </legend>
        <p className="text-xs text-gray-400 -mt-1">
          {isGupshup
            ? "Paste each template's UUID from Gupshup. Leave blank to use the default names — Gupshup will only accept them if a template with that exact name exists on your app."
            : "Leave blank to use the system defaults. Must match templates approved in your Meta account."}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FormField label="Lead reply">
            <Input value={leadReply} onChange={(e) => setLeadReply(e.target.value)} placeholder={isGupshup ? "uuid…" : "velolead_lead_reply"} maxLength={100} />
          </FormField>
          <FormField label="Follow-up">
            <Input value={followUp} onChange={(e) => setFollowUp(e.target.value)} placeholder={isGupshup ? "uuid…" : "velolead_follow_up"} maxLength={100} />
          </FormField>
          <FormField label="Owner alert">
            <Input value={ownerAlert} onChange={(e) => setOwnerAlert(e.target.value)} placeholder={isGupshup ? "uuid…" : "velolead_owner_alert"} maxLength={100} />
          </FormField>
        </div>
      </fieldset>

      <div className="flex items-center gap-3 flex-wrap">
        <Button variant="primary" onClick={handleSave} loading={isPending} disabled={!canSave}>
          {isEdit ? "Save changes" : "Connect WhatsApp"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={isPending}>Cancel</Button>
        {error && <p className="text-sm text-hot">{error}</p>}
      </div>
    </div>
  );
}

/**
 * Collapsible "where do I find these?" walkthrough.
 *
 * The fields below used to carry one-line hints like "From Meta → WhatsApp →
 * API Setup". That is enough for someone who has seen the screen before and
 * useless to everyone else — and connecting WhatsApp is the single step that
 * gates the entire product. A business owner who stalls here never sends a lead
 * and never finds out whether Velolead works.
 *
 * Collapsed by default so it never clutters the form for a repeat visit.
 */
function SetupGuide({
  title,
  steps,
  footer,
}: {
  title:   string;
  steps:   React.ReactNode[];
  footer?: string;
}) {
  return (
    <details className="group rounded-lg border border-brand/20 bg-brand/5">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-xs font-semibold text-brand list-none">
        <span className="transition-transform group-open:rotate-90" aria-hidden>▸</span>
        {title}
      </summary>
      <div className="px-3 pb-3 pt-0.5">
        <ol className="space-y-2">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-2.5 text-xs text-gray-600 leading-relaxed">
              <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[10px] font-bold text-brand">
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        {footer && (
          <p className="mt-2.5 border-t border-brand/15 pt-2 text-xs text-gray-500 leading-relaxed">
            {footer}
          </p>
        )}
      </div>
    </details>
  );
}

/**
 * Create and read Velolead's default templates on an org's own WhatsApp Business
 * Account through the Graph API. The Meta counterpart of the template half of
 * gupshupOnboarding.ts. Copy comes only from defaultTemplates.ts.
 *
 * Nothing here touches the database, so it is safe to retry. The token goes in the
 * Authorization header, never the URL, so it cannot reach a log through a URL.
 *
 * Meta documents no error code for "this name and language already exists", so
 * nothing here depends on one. A failed create is checked by listing again: if the
 * template is there, it was not a failure.
 */
import { fetchWithTimeout } from "@/lib/fetchWithTimeout";
import { GRAPH_VERSION } from "@/lib/metaGraphVersion";
import { redactSecrets } from "@/lib/redactSecrets";
import {
  BOOKING_TEMPLATE_KEYS,
  CORE_TEMPLATE_KEYS,
  DEFAULT_TEMPLATES,
  type DefaultTemplate,
  type TemplateKey,
} from "../defaultTemplates";
import { TEMPLATE_STATUS_PROVISION_FAILED } from "../waCreds";
import { summarizeBookingTemplateStatus, summarizeTemplateStatus } from "./gupshupOnboarding";

/** Far beyond Meta's largest account. Only here so a bad cursor cannot loop for ever. */
const MAX_LIST_PAGES = 100;

export class MetaTemplateError extends Error {
  readonly status: number;
  readonly code?:  number;
  constructor(status: number, message: string, code?: number) {
    super(redactSecrets(message));
    this.name   = "MetaTemplateError";
    this.status = status;
    this.code   = code;
  }
}

export interface MetaTemplateRow {
  id?:      string;
  name:     string;
  language: string;
  status:   string;
}

interface WabaArgs {
  wabaId:      string;
  accessToken: string;
}

async function graphError(res: Response, what: string): Promise<MetaTemplateError> {
  const text = await res.text().catch(() => "");
  let code: number | undefined;
  let message = text.slice(0, 300);
  try {
    const parsed = JSON.parse(text) as { error?: { code?: number; message?: string; error_user_msg?: string } };
    code    = parsed.error?.code;
    message = parsed.error?.error_user_msg || parsed.error?.message || message;
  } catch { /* not JSON, keep the raw text */ }
  return new MetaTemplateError(res.status, `${what}: HTTP ${res.status}${code ? ` code ${code}` : ""}: ${message}`, code);
}

function templatesUrl(wabaId: string): URL {
  return new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(wabaId)}/message_templates`);
}

/** Every template on the account. Meta pages this list, so one page is not the truth. */
export async function listMetaTemplates({ wabaId, accessToken }: WabaArgs): Promise<MetaTemplateRow[]> {
  const rows: MetaTemplateRow[] = [];
  let after: string | undefined;

  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const url = templatesUrl(wabaId);
    url.searchParams.set("fields", "id,name,language,status");
    url.searchParams.set("limit", "100");
    if (after) url.searchParams.set("after", after);

    const res = await fetchWithTimeout(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw await graphError(res, "List templates failed");

    const body = await res.json() as {
      data?:   MetaTemplateRow[];
      paging?: { cursors?: { after?: string }; next?: string };
    };
    rows.push(...(body.data ?? []));

    after = body.paging?.next ? body.paging.cursors?.after : undefined;
    if (!after) return rows;
  }
  throw new MetaTemplateError(0, `List templates failed: more than ${MAX_LIST_PAGES} pages`);
}

/** The request body for one template. UTILITY and positional, like the Gupshup path. */
export function buildCreateBody(def: DefaultTemplate, language: string): Record<string, unknown> {
  return {
    name:                  def.elementName,
    language,
    category:              "UTILITY",
    allow_category_change: true,
    parameter_format:      "POSITIONAL",
    components: [
      {
        type: "BODY",
        text: def.content,
        ...(def.samples.length > 0 ? { example: { body_text: [def.samples] } } : {}),
      },
    ],
  };
}

async function createMetaTemplate(args: WabaArgs, def: DefaultTemplate, language: string): Promise<void> {
  const res = await fetchWithTimeout(templatesUrl(args.wabaId).toString(), {
    method:  "POST",
    headers: { Authorization: `Bearer ${args.accessToken}`, "Content-Type": "application/json" },
    body:    JSON.stringify(buildCreateBody(def, language)),
  });
  if (!res.ok) throw await graphError(res, `Create ${def.elementName} failed`);
}

/**
 * Meta has more statuses than our three labels, so collapse them by what they mean
 * for sending. PAUSED and DISABLED are not "still in review": a template in those
 * states cannot send and may never come back, so they must not read as a wait.
 */
export function normalizeMetaStatus(status: string): "APPROVED" | "PENDING" | "REJECTED" {
  const s = status.toUpperCase();
  if (s === "APPROVED") return "APPROVED";
  if (s === "PENDING" || s === "IN_APPEAL") return "PENDING";
  if (["REJECTED", "DISABLED", "PAUSED", "LIMIT_EXCEEDED", "ARCHIVED", "PENDING_DELETION", "DELETED"].includes(s)) {
    return "REJECTED";
  }
  return "PENDING"; // A status Meta adds later: wait and show it, never send blind.
}

export type MetaCoreStatus = "approved" | "pending" | "rejected" | typeof TEMPLATE_STATUS_PROVISION_FAILED;

export interface MetaTemplateResult {
  names:         Partial<Record<TemplateKey, string>>;
  templateIds:   Record<string, string>;
  /** Per template, as Meta reported it. For the owner and for debugging. */
  statuses:      Record<string, string>;
  /** Gates first contact. Computed from CORE templates only. */
  status:        MetaCoreStatus;
  /** Gates appointment reminders only. Can never hold up first contact. */
  bookingStatus: MetaCoreStatus;
  /** Why a template we wanted is not on the account. Empty when all are there. */
  failures:      Record<string, string>;
}

function summarize(
  keys: readonly TemplateKey[],
  rowFor: (key: TemplateKey) => MetaTemplateRow | undefined,
  summarizer: (statuses: string[]) => "approved" | "pending" | "rejected",
): MetaCoreStatus {
  const rows    = keys.map(rowFor);
  const present = rows.filter((r): r is MetaTemplateRow => Boolean(r));
  const label   = summarizer(present.map((r) => normalizeMetaStatus(r.status)));
  if (label === "rejected") return label;
  // A missing template is not "awaiting approval". Nothing was submitted, so saying
  // pending would ask the owner to wait for an answer that can never arrive.
  return present.length < rows.length ? TEMPLATE_STATUS_PROVISION_FAILED : label;
}

/** Match the account's templates onto our defaults, for exactly one language. */
export function mapMetaTemplates(
  rows: MetaTemplateRow[],
  language: string,
  failures: Record<string, string> = {},
): MetaTemplateResult {
  const rowFor = (key: TemplateKey) => {
    const def = DEFAULT_TEMPLATES.find((d) => d.key === key)!;
    // Exact language: a send names one language, and the same name in another
    // language does not satisfy it.
    return rows.find((r) => r.name === def.elementName && r.language === language);
  };

  const names:       MetaTemplateResult["names"]       = {};
  const templateIds: MetaTemplateResult["templateIds"] = {};
  const statuses:    MetaTemplateResult["statuses"]    = {};
  for (const def of DEFAULT_TEMPLATES) {
    const row = rowFor(def.key);
    if (!row) continue;
    names[def.key]            = def.elementName;
    statuses[def.elementName] = row.status;
    if (row.id) templateIds[def.elementName] = row.id;
  }

  return {
    names,
    templateIds,
    statuses,
    status:        summarize(CORE_TEMPLATE_KEYS, rowFor, summarizeTemplateStatus),
    bookingStatus: summarize(BOOKING_TEMPLATE_KEYS, rowFor, summarizeBookingTemplateStatus),
    // Only what is still missing. A create that "failed" because the template
    // already exists has nothing left to report.
    failures: Object.fromEntries(
      Object.entries(failures).filter(([name]) => !statuses[name]),
    ),
  };
}

/**
 * Create whichever defaults are missing and report where all of them stand. One
 * template failing does not stop the others, and the caller sees which one failed.
 * Throws only when the account cannot be listed at all.
 */
export async function ensureMetaTemplates(args: WabaArgs & { language: string }): Promise<MetaTemplateResult> {
  const existing = await listMetaTemplates(args);
  const has = (def: DefaultTemplate) =>
    existing.some((r) => r.name === def.elementName && r.language === args.language);

  const missing = DEFAULT_TEMPLATES.filter((def) => !has(def));
  if (missing.length === 0) return mapMetaTemplates(existing, args.language);

  const failures: Record<string, string> = {};
  for (const def of missing) {
    try {
      await createMetaTemplate(args, def, args.language);
    } catch (err) {
      failures[def.elementName] = err instanceof Error ? err.message : String(err);
    }
  }
  return mapMetaTemplates(await listMetaTemplates(args), args.language, failures);
}

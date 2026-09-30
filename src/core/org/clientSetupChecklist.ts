/**
 * What still has to be filled in before a client business can answer leads.
 *
 * An agency adds a client with nothing but a name, and the client view then
 * showed "No leads yet" — true, and useless. It never said that the AI has no
 * idea what this business sells, that nobody would get the hot-lead alerts, or
 * that no WhatsApp number is connected. This is that list, in the order that
 * decides whether a lead gets answered at all.
 */
import type { PrismaClient } from "@prisma/client";
import { db } from "@/db/prisma";

export interface ChecklistItem {
  key:   string;
  label: string;
  /** Where this is done, so the first-run card can link straight to it. */
  href:  string;
  /** Why it matters, in the words the agency would explain it to their client. */
  why:   string;
  done:  boolean;
}

export interface ClientSetupChecklist {
  items:   ChecklistItem[];
  missing: number;
}

type Reader = Pick<PrismaClient, "organization" | "offering" | "leadSource">;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Whose setup this is. The same six checks answer both questions, but not in the
 * same words: an agency reads about "this client's WhatsApp number", an owner
 * reads about "your WhatsApp number". Sharing the checks and splitting only the
 * wording keeps the dashboard's first-run state from drifting out of agreement
 * with the agency's client card about what "set up" means.
 */
export type ChecklistVoice = "client" | "self";

export async function getClientSetupChecklist(
  orgId: string,
  client: Reader = db,
  voice: ChecklistVoice = "client",
): Promise<ClientSetupChecklist> {
  const self = voice === "self";
  const [org, offerings, sources] = await Promise.all([
    client.organization.findUnique({
      where:  { id: orgId },
      select: { config: true, whatsappAccount: { select: { id: true } } },
    }),
    client.offering.count({ where: { orgId } }),
    client.leadSource.count({ where: { orgId, isActive: true } }),
  ]);

  const config   = (org?.config ?? {}) as Record<string, unknown>;
  const business = (config.business ?? {}) as Record<string, unknown>;
  const topics   = Array.isArray(business.qualifyingTopics) ? business.qualifyingTopics : [];

  const items: ChecklistItem[] = [
    {
      key:   "whatsapp",
      href:  "/settings/channels",
      label: self ? "Connect your WhatsApp number" : "Connect this client's WhatsApp number",
      why:   self
        ? "Until it is connected your leads are saved but never messaged."
        : "Until it is connected their leads are saved but never messaged.",
      done:  Boolean(org?.whatsappAccount),
    },
    {
      key:   "owner",
      href:  "/settings/org",
      label: self ? "Add the number your alerts should go to" : "Add the owner's WhatsApp number",
      why:   self
        ? "Where you get told about a hot lead. It must be a different phone from the one above."
        : "This is where their hot-lead alerts go.",
      done:  str(config.ownerWhatsappNumber).length > 0,
    },
    {
      key:   "description",
      href:  "/settings/org",
      label: self ? "Describe what your business does" : "Describe what this business does",
      why:   "Every reply the AI writes is built on it.",
      done:  str(business.description).length > 0,
    },
    {
      key:   "topics",
      href:  "/settings/org",
      label: "Set the qualifying questions",
      why:   "What the AI asks each lead before scoring it.",
      done:  topics.length > 0,
    },
    {
      key:   "offerings",
      href:  "/settings/offerings",
      label: "Enter the price list",
      why:   "The AI only ever quotes prices you have entered — never its own.",
      done:  offerings > 0,
    },
    {
      key:   "source",
      href:  "/sources",
      label: "Connect a lead source",
      // The website form has no "connect" button — it is a snippet to paste —
      // so say plainly how this item ticks, or it reads as a step nobody can do.
      why:   self
        ? "Where your leads arrive from. For the website form, this ticks itself when the first lead arrives."
        : "Paste the website snippet (below on Settings) into their site. This ticks itself when the first lead arrives.",
      done:  sources > 0,
    },
  ];

  return { items, missing: items.filter((i) => !i.done).length };
}

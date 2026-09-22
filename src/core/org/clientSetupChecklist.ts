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

export async function getClientSetupChecklist(
  orgId: string,
  client: Reader = db,
): Promise<ClientSetupChecklist> {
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
      label: "Connect this client's WhatsApp number",
      why:   "Until it is connected their leads are saved but never messaged.",
      done:  Boolean(org?.whatsappAccount),
    },
    {
      key:   "owner",
      label: "Add the owner's WhatsApp number",
      why:   "This is where their hot-lead alerts go.",
      done:  str(config.ownerWhatsappNumber).length > 0,
    },
    {
      key:   "description",
      label: "Describe what this business does",
      why:   "Every reply the AI writes is built on it.",
      done:  str(business.description).length > 0,
    },
    {
      key:   "topics",
      label: "Set the qualifying questions",
      why:   "What the AI asks each lead before scoring it.",
      done:  topics.length > 0,
    },
    {
      key:   "offerings",
      label: "Enter the price list",
      why:   "The AI only ever quotes prices you have entered — never its own.",
      done:  offerings > 0,
    },
    {
      key:   "source",
      label: "Connect a lead source",
      why:   "Where this client's leads arrive from — website form, Google Ads, IndiaMART.",
      done:  sources > 0,
    },
  ];

  return { items, missing: items.filter((i) => !i.done).length };
}

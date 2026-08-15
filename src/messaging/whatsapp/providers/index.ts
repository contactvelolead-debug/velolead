/**
 * WhatsApp provider resolver.
 *
 * getProvider(creds) returns the transport to send through, based on the org's
 * creds.provider field. Today that is ALWAYS the Meta Cloud API (the column
 * defaults to "meta_cloud" and every existing row has it). A BSP branch
 * (e.g. creds?.provider === "gupshup") slots in here next, with no change to the
 * call sites that consume the WhatsAppProvider interface.
 */
import type { WhatsAppSendCreds } from "../waCreds";
import { createMetaCloudProvider } from "./metaCloud";
import { createGupshupProvider } from "./gupshup";
import type { WhatsAppProvider } from "./types";

export type {
  WhatsAppProvider,
  SendTemplateArgs,
  SendTextArgs,
  WhatsAppSendOutcome,
} from "./types";
export { MetaWhatsAppError } from "./metaCloud";
export { GupshupError, type GupshupProviderConfig } from "./gupshup";

export function getProvider(creds?: WhatsAppSendCreds | null): WhatsAppProvider {
  // Org's transport is chosen by its provider field (defaults to "meta_cloud").
  if (creds?.provider === "gupshup") return createGupshupProvider(creds);
  return createMetaCloudProvider(creds);
}

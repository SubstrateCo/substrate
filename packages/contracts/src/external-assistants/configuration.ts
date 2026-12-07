import { agentAvatarCode } from "../agents/avatar.ts";
import { agentOptionalAppIds } from "../agents/input.ts";
import { utcTimestamp } from "../timestamps.ts";
import { wakeChannelEndedReasons, wakeDeliveryStatuses } from "./events.ts";
import { externalAssistantLimits, externalJoinKinds, externalProviders } from "./providers.ts";
import { z } from "zod";

const id = z.uuid();
const name = z.string().trim().min(1).max(externalAssistantLimits.nameLength);
const label = z.string().trim().min(1).max(externalAssistantLimits.labelLength);
const instructions = z.string().max(externalAssistantLimits.instructionsLength);
/** Optional apps whose tools the assistant does not get, as for internal agents. */
const disabledApps = z
  .array(z.enum(agentOptionalAppIds))
  .max(agentOptionalAppIds.length)
  .refine((apps) => new Set(apps).size === apps.length, "Apps must be unique.");

/** active: the assistant has a live signal URL. ended: its last URL ended. */
export const signalUrlStatuses = ["active", "missing", "ended"] as const;
export type SignalUrlStatus = (typeof signalUrlStatuses)[number];

/**
 * The owner's webhook for instant wakes. The URL and the sender key are never shown again.
 * active: the server sends wakes there. ended: it stopped, for `endedReason`.
 */
export const externalWebhookStatus = z.object({
  status: z.enum(["active", "ended"]),
  endedReason: z.enum(wakeChannelEndedReasons).nullable(),
  /** The first time the webhook accepted a wake. Null until then. */
  verifiedAt: utcTimestamp.nullable(),
  /** The last wake the webhook accepted. */
  lastDeliveryAt: utcTimestamp.nullable(),
  lastStatus: z.enum(wakeDeliveryStatuses).nullable(),
});
export type ExternalWebhookStatus = z.output<typeof externalWebhookStatus>;

/**
 * The MCP event subscriptions the assistant's client made itself (`events/subscribe`). active:
 * the live ones. refreshBefore: the soonest a live one ends unless the client renews it.
 */
export const externalEventSubscriptions = z.object({
  active: z.number().int().nonnegative(),
  refreshBefore: utcTimestamp.nullable(),
});
export type ExternalEventSubscriptions = z.output<typeof externalEventSubscriptions>;

export const externalAssistantConfiguration = z.object({
  id,
  organizationId: z.string(),
  provider: z.enum(externalProviders),
  name: z.string(),
  label: z.string().nullable(),
  instructions: z.string(),
  enabled: z.boolean(),
  disabledApps: z.array(z.enum(agentOptionalAppIds)),
  avatar: agentAvatarCode,
  verifiedAt: utcTimestamp.nullable(),
  connection: z.object({
    /** How the assistant connects, from its provider: a key, or an OAuth sign-in. */
    kind: z.enum(externalJoinKinds),
    /** OAuth only: when the owner allowed the current connection. Null when not connected. */
    connectedAt: utcTimestamp.nullable(),
    /** Key only: the start of the current key, to tell keys apart. Never the whole key. */
    keyPrefix: z.string().nullable(),
    keyCreatedAt: utcTimestamp.nullable(),
    lastSeenAt: utcTimestamp.nullable(),
    signalUrl: z.enum(signalUrlStatuses),
    /** Null when the owner has set no webhook. */
    webhook: externalWebhookStatus.nullable(),
    eventSubscriptions: externalEventSubscriptions,
  }),
});
export type ExternalAssistantConfiguration = z.output<typeof externalAssistantConfiguration>;

export const createExternalAssistantInput = z.strictObject({
  provider: z.enum(externalProviders),
  name,
  label: label.optional(),
  instructions: instructions.optional(),
});
export type CreateExternalAssistantInput = z.input<typeof createExternalAssistantInput>;
export type CreateExternalAssistantValues = z.output<typeof createExternalAssistantInput>;

/** Changes only the supplied fields. A null label removes it. */
export const updateExternalAssistantInput = z.strictObject({
  id,
  name: name.optional(),
  label: label.nullable().optional(),
  instructions: instructions.optional(),
  enabled: z.boolean().optional(),
  disabledApps: disabledApps.optional(),
  /** A new look, as for internal agents. */
  avatar: agentAvatarCode.optional(),
});
export type UpdateExternalAssistantInput = z.input<typeof updateExternalAssistantInput>;
export type UpdateExternalAssistantValues = z.output<typeof updateExternalAssistantInput>;

export const externalAssistantIdInput = z.strictObject({ id });
export type ExternalAssistantIdInput = z.input<typeof externalAssistantIdInput>;

/** A new key. The server returns the whole key only once and stores only its hash. */
export const issuedExternalKey = z.object({ key: z.string(), keyPrefix: z.string() });
export type IssuedExternalKey = z.output<typeof issuedExternalKey>;

/**
 * The owner's webhook: the URL and the sender key they copy from the provider. The key is
 * write-only: the server stores it encrypted and never returns it.
 */
export const setExternalWebhookInput = z.strictObject({
  id,
  url: z
    .url({ protocol: /^https$/, error: "Enter the webhook's https:// URL." })
    .max(2048, "The URL is too long."),
  key: z
    .string()
    .trim()
    .min(8, "Paste the whole sender key.")
    .max(1024, "The sender key is too long.")
    .regex(/^[\x21-\x7e]+$/, "The sender key has spaces or other characters a key cannot have."),
});
export type SetExternalWebhookInput = z.input<typeof setExternalWebhookInput>;

/** What a test wake to the webhook did, and the status it answered with (null: no answer). */
export const externalWebhookTestResult = z.object({
  outcome: z.enum(wakeDeliveryStatuses),
  httpStatus: z.number().int().nullable(),
});
export type ExternalWebhookTestResult = z.output<typeof externalWebhookTestResult>;

export const externalAssistantCatalog = z.object({
  assistants: z.array(externalAssistantConfiguration),
  /**
   * The server's public base URL. An assistant's MCP URL is `externalMcpUrl(serverUrl, id)`. The
   * app's own origin is not it: the desktop app and the dev server only proxy the app's API.
   */
  serverUrl: z.string(),
});
export type ExternalAssistantCatalog = z.output<typeof externalAssistantCatalog>;

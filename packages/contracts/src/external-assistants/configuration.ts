import { agentCommonFields, agentInstructions, agentName } from "../agents/input.ts";
import { utcTimestamp } from "../timestamps.ts";
import { wakeChannelEndedReasons, wakeDeliveryStatuses } from "./events.ts";
import { externalAssistantLimits, externalJoinKinds, externalProviders } from "./providers.ts";
import { z } from "zod";

const id = z.uuid();
// The name and instructions are every agent's fields, with the agents' rules.
const name = agentName;
/** The account label of an external agent: connection data, beside the agent's own fields. */
export const externalLabel = z.string().trim().min(1).max(externalAssistantLimits.labelLength);
const instructions = agentInstructions;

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

/** An external agent: another provider's assistant, with its connection. */
export const externalAssistantConfiguration = z.object({
  ...agentCommonFields,
  kind: z.literal("external"),
  provider: z.enum(externalProviders),
  label: z.string().nullable(),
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
  label: externalLabel.optional(),
  instructions: instructions.optional(),
});
export type CreateExternalAssistantInput = z.input<typeof createExternalAssistantInput>;
export type CreateExternalAssistantValues = z.output<typeof createExternalAssistantInput>;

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

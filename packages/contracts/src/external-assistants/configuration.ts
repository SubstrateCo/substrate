import { agentAvatarCode } from "../agents/avatar.ts";
import { agentOptionalAppIds } from "../agents/input.ts";
import { utcTimestamp } from "../timestamps.ts";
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

export const externalAssistantCatalog = z.object({
  assistants: z.array(externalAssistantConfiguration),
  /**
   * The server's public base URL. An assistant's MCP URL is `externalMcpUrl(serverUrl, id)`. The
   * app's own origin is not it: the desktop app and the dev server only proxy the app's API.
   */
  serverUrl: z.string(),
});
export type ExternalAssistantCatalog = z.output<typeof externalAssistantCatalog>;

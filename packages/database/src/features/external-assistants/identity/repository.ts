import { generateAvatarCode } from "@substrate/agent-avatars/config";
import { agentAvatarCode } from "@substrate/contracts/agents";
import {
  externalAssistantLimits,
  externalKeyPrefix,
  externalKeyStartLength,
  isExternalKey,
  type CreateExternalAssistantValues,
  type ExternalAssistantConfiguration,
  type ExternalProvider,
  type IssuedExternalKey,
  type SignalUrlStatus,
  type UpdateExternalAssistantValues,
} from "@substrate/contracts/external-assistants";
import { newId } from "@substrate/contracts/ids";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { createActor } from "../../../core/actors/provisioning/provisioning";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { apikey } from "../../../core/authentication/api-keys.schema";
import { effectsFor, type Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import { AccessDeniedError, ValidationError, violatedConstraint } from "../../../errors";
import { deleteAgentDirectMessages } from "../../messaging/conversations/direct-messages/agent-dms";
import { endSignalUrl, signalUrlStatusOf } from "../receiving/receiving";
import { cancelAssistantRequests } from "../requests/requests";
import { deleteWakeChannels, webhookStatus, webhookSummaryOf } from "../wake/channels";
import {
  endEventSubscriptions,
  eventSubscriptionStatus,
  eventSubscriptionsOf,
} from "../wake/subscriptions";
import { authenticateLiveExternalAssistant } from "./live-identity";
import { externalOAuthConnection, removeExternalOAuthConnection } from "./oauth-connection";
import { and, count, eq, exists, gt, isNull, ne, or, sql } from "drizzle-orm";
import { createHash } from "node:crypto";

type AgentRow = typeof userAgents.$inferSelect;
type ConnectionRow = typeof externalAssistants.$inferSelect;
type LiveKey = { start: string | null; createdAt: Date } | null;

/**
 * The hash the Better Auth API-key plugin stores in `apikey.key`: SHA-256 of the whole key, as
 * unpadded base64url (its `defaultKeyHasher`). Authentication finds a key by it.
 */
export function hashExternalKey(key: string) {
  return createHash("sha256").update(key).digest("base64url");
}

/** The part of a key the owner sees again: the letters after the prefix that `start` keeps. */
const shownKeyPart = (start: string) =>
  start.slice(externalKeyPrefix.length, externalKeyStartLength);

/** A key the plugin created for an assistant, to bind to it. */
export interface CreatedExternalKey {
  /** The `apikey` row. */
  id: string;
  /** The whole key. It is returned to the owner once and never stored. */
  key: string;
}

/**
 * Deletes the owner's keys of one assistant, except `keep`. The plugin marks each with the
 * assistant in its metadata, so this also deletes keys created for the assistant that a failed
 * issue never bound.
 */
async function deleteAssistantKeys(
  tx: DatabaseExecutor,
  userId: string,
  assistantId: string,
  keep?: string,
) {
  await tx
    .delete(apikey)
    .where(
      and(
        eq(apikey.referenceId, userId),
        sql`${apikey.metadata}::jsonb ->> 'assistantId' = ${assistantId}`,
        keep === undefined ? undefined : ne(apikey.id, keep),
      ),
    );
}

function configuration(
  row: AgentRow,
  connection: ConnectionRow,
  credential: LiveKey,
  signalUrlStatus: SignalUrlStatus,
  webhook: string | null,
  eventSubscriptions: string | null,
): ExternalAssistantConfiguration {
  return {
    id: row.id,
    organizationId: row.organizationId,
    // A row of kind external always has a provider (user_agents_kind_check).
    provider: row.provider!,
    name: row.name,
    label: connection.label,
    instructions: row.instructions,
    enabled: row.enabled,
    disabledApps: row.disabledApps,
    avatar: row.avatarCode,
    verifiedAt: connection.verifiedAt?.toISOString() ?? null,
    connection: {
      ...externalOAuthConnection({ provider: row.provider!, ...connection }),
      keyPrefix: credential?.start ? shownKeyPart(credential.start) : null,
      keyCreatedAt: credential?.createdAt.toISOString() ?? null,
      lastSeenAt: connection.lastSeenAt?.toISOString() ?? null,
      signalUrl: signalUrlStatus,
      webhook: webhookStatus(webhook),
      eventSubscriptions: eventSubscriptionStatus(eventSubscriptions),
    },
  };
}

const liveKey = {
  start: apikey.start,
  createdAt: apikey.createdAt,
};

/** The owner's external agents in one organization: their `user_agents` rows and connections. */
export function createExternalAssistantRepository(
  db: DatabaseExecutor,
  userId: string,
  organizationId: string,
) {
  const owned = and(
    eq(userAgents.kind, "external"),
    eq(userAgents.userId, userId),
    eq(userAgents.organizationId, organizationId),
    isNull(userAgents.deletedAt),
  );
  const own = (id: string) => and(eq(userAgents.id, id), owned);
  /** The connection of the owner's assistant `id`, for an update of connection state. */
  const ownConnection = (id: string) =>
    and(
      eq(externalAssistants.userAgentId, id),
      exists(db.select({ id: userAgents.id }).from(userAgents).where(own(id))),
    );
  /**
   * `shown` is true when members see the change: the assistant's name, look or whether it is on.
   */
  function changed(tx: DatabaseExecutor, shown: boolean) {
    effectsFor(tx).hint({ audience: realtimeKeys.user(userId), domain: "agents" });
    if (shown)
      effectsFor(tx).hint({
        audience: realtimeKeys.organization(organizationId),
        domain: "profile",
      });
  }
  function select(tx: DatabaseExecutor, where: ReturnType<typeof own>) {
    return tx
      .select({
        assistant: userAgents,
        connection: externalAssistants,
        credential: liveKey,
        // In the same statement as the list: one index probe per assistant.
        signalUrl: signalUrlStatusOf(userAgents.id),
        webhook: webhookSummaryOf(userAgents.id),
        eventSubscriptions: eventSubscriptionsOf(userAgents.id),
      })
      .from(userAgents)
      .innerJoin(externalAssistants, eq(externalAssistants.userAgentId, userAgents.id))
      .leftJoin(apikey, eq(apikey.id, externalAssistants.apiKeyId))
      .where(where);
  }
  async function read(tx: DatabaseExecutor, id: string) {
    const [row] = await select(tx, own(id));
    if (!row) throw new AccessDeniedError();
    return configuration(
      row.assistant,
      row.connection,
      row.credential,
      row.signalUrl,
      row.webhook,
      row.eventSubscriptions,
    );
  }
  return {
    async list(): Promise<ExternalAssistantConfiguration[]> {
      // IDs are UUIDv7: this is creation order.
      const rows = await select(db, owned).orderBy(userAgents.id);
      return rows.map((row) =>
        configuration(
          row.assistant,
          row.connection,
          row.credential,
          row.signalUrl,
          row.webhook,
          row.eventSubscriptions,
        ),
      );
    },
    /**
     * The agent of kind external, its connection and its actor are created together, as
     * `createAgent` creates an agent with its actor.
     */
    async create(input: CreateExternalAssistantValues): Promise<ExternalAssistantConfiguration> {
      return db.transaction(async (tx) => {
        const [membership] = await tx
          .select({ id: member.id })
          .from(member)
          .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
        if (!membership) throw new AccessDeniedError();
        const [existing] = await tx.select({ count: count() }).from(userAgents).where(owned);
        if (existing!.count >= externalAssistantLimits.perUser)
          throw new ValidationError(
            `You can connect up to ${externalAssistantLimits.perUser} assistants in a workspace. Remove one first.`,
          );
        const id = newId();
        const [row] = await tx
          .insert(userAgents)
          .values({
            id,
            kind: "external",
            provider: input.provider,
            userId,
            organizationId,
            name: input.name,
            instructions: input.instructions ?? "",
            avatarCode: generateAvatarCode(id),
          })
          .returning();
        const [connection] = await tx
          .insert(externalAssistants)
          .values({ userAgentId: id, label: input.label ?? null })
          .returning();
        await createActor(tx, { organizationId, type: "agent", userAgentId: id });
        changed(tx, true);
        return configuration(row!, connection!, null, "missing", null, null);
      });
    },
    /** Changes only the supplied fields. */
    async update(input: UpdateExternalAssistantValues): Promise<ExternalAssistantConfiguration> {
      const values: Partial<typeof userAgents.$inferInsert> = {};
      if (input.name !== undefined) values.name = input.name;
      if (input.instructions !== undefined) values.instructions = input.instructions;
      if (input.enabled !== undefined) values.enabled = input.enabled;
      if (input.disabledApps !== undefined) values.disabledApps = input.disabledApps;
      if (input.avatar !== undefined) {
        if (!agentAvatarCode.safeParse(input.avatar).success)
          throw new ValidationError("Choose a look from the avatar picker.");
        values.avatarCode = input.avatar;
      }
      if (!Object.keys(values).length && input.label === undefined) return read(db, input.id);
      const [row] = Object.keys(values).length
        ? await db
            .update(userAgents)
            .set(values)
            .where(own(input.id))
            .returning({ id: userAgents.id })
        : await db.select({ id: userAgents.id }).from(userAgents).where(own(input.id));
      if (!row) throw new AccessDeniedError();
      if (input.label !== undefined)
        await db
          .update(externalAssistants)
          .set({ label: input.label })
          .where(eq(externalAssistants.userAgentId, row.id));
      // A turned-off assistant's requests can no longer be approved or answered.
      if (input.enabled === false) {
        await cancelAssistantRequests(db, { assistantId: row.id, userId, organizationId });
        // Its client subscribed with a credential that stops working now.
        await endEventSubscriptions(db, row.id, "revoked");
      }
      changed(
        db,
        values.name !== undefined ||
          values.enabled !== undefined ||
          values.avatarCode !== undefined,
      );
      return read(db, row.id);
    },
    /**
     * Removes the assistant and ends its key. Its actor stays, so the messages it wrote keep
     * their author.
     */
    async remove(id: string): Promise<null> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(userAgents)
          .set({ deletedAt: new Date(), enabled: false })
          .where(own(id))
          .returning({ id: userAgents.id });
        if (!row) throw new AccessDeniedError();
        // Deleting the key row also clears `api_key_id` (ON DELETE SET NULL).
        await deleteAssistantKeys(tx, userId, row.id);
        await removeExternalOAuthConnection(tx, userId, row.id);
        await endSignalUrl(tx, row.id, "assistant_removed");
        // The owner's webhook key goes with the assistant: nothing sends to it again.
        await deleteWakeChannels(tx, row.id);
        await deleteAgentDirectMessages(tx, userId, row.id);
        await cancelAssistantRequests(tx, { assistantId: row.id, userId, organizationId });
        changed(tx, true);
        return null;
      });
    },
    /** Refuses before the plugin creates a key for an assistant that is not the owner's. */
    async requireKeyable(id: string): Promise<null> {
      const [assistant] = await db.select({ id: userAgents.id }).from(userAgents).where(own(id));
      if (!assistant) throw new AccessDeniedError();
      return null;
    },
    /**
     * Makes a key the plugin just created the assistant's one live key, and ends the old key.
     *
     * The plugin creates keys through its own connection, so a replacement takes two commits:
     * 1. The plugin commits the new `apikey` row. It is valid for nothing yet: authentication
     *    accepts only the key that `external_assistants.api_key_id` names.
     * 2. This transaction points `api_key_id` at the new key, deletes the assistant's other keys
     *    and ends its signal URL. The old key stops and the new one starts in the same commit.
     * A crash or failure between 1 and 2 leaves an unbound row that authenticates nothing; the
     * caller deletes it (`discardKey`), and the next replacement or removal deletes it anyway.
     * Concurrent replacements: the later one deletes the earlier key; if that key was the one the
     * later transaction binds, its foreign key fails and the caller is told to try again.
     */
    async bindKey(id: string, created: CreatedExternalKey): Promise<IssuedExternalKey> {
      return db.transaction(async (tx) => {
        let row;
        try {
          [row] = await tx
            .update(externalAssistants)
            // A new key is not seen yet: its first call announces it again.
            .set({ apiKeyId: created.id, lastSeenAt: null })
            .where(ownConnection(id))
            .returning({ id: externalAssistants.userAgentId });
        } catch (error) {
          if (
            error instanceof Error &&
            violatedConstraint(error) === "external_assistants_api_key_id_apikey_id_fk"
          )
            throw new ValidationError("Another key was issued at the same time. Try again.");
          throw error;
        }
        if (!row) throw new AccessDeniedError();
        await deleteAssistantKeys(tx, userId, row.id, created.id);
        // The hook was set up with the old key; the assistant sets it up again with the new one.
        await endSignalUrl(tx, row.id, "credential_replaced");
        // The old key's event subscriptions end with it; the client subscribes again with the new.
        await endEventSubscriptions(tx, row.id, "revoked");
        changed(tx, false);
        return { key: created.key, keyPrefix: shownKeyPart(created.key) };
      });
    },
    /** Deletes a key the plugin created for this owner while no assistant names it. */
    async discardKey(keyId: string): Promise<null> {
      await db
        .delete(apikey)
        .where(
          and(
            eq(apikey.id, keyId),
            eq(apikey.referenceId, userId),
            sql`NOT EXISTS (SELECT 1 FROM ${externalAssistants} WHERE ${externalAssistants.apiKeyId} = ${apikey.id})`,
          ),
        );
      return null;
    },
  };
}

export interface ExternalAssistantIdentity {
  assistantId: string;
  userId: string;
  organizationId: string;
  actorEntityId: string;
  provider: ExternalProvider;
  name: string;
  disabledApps: AgentRow["disabledApps"];
}

export interface AuthenticatedExternalAssistant extends ExternalAssistantIdentity {
  /**
   * This call was the first use of the current key or OAuth connection. Publish
   * `externalAssistantFirstContactHint` once.
   */
  firstContact: boolean;
}

/**
 * Trusted, for the server's authentication layer: the assistant a key names, while the key is
 * live, the assistant is on, its actor is active and its owner's email is verified. On an
 * assistant's own URL, `pathAssistantId` is part of the read, so another assistant's key matches
 * no row and marks nothing seen. Marks the assistant seen at most once a minute.
 *
 * It reads the API-key plugin's table itself instead of calling `auth.api.verifyApiKey`, which
 * costs 3 statements per call (a read and 2 writes for its rate limit and `updatedAt`). This is
 * one read, plus one guarded write of `last_seen_at` at most once a minute. The plugin's per-key
 * rate limit therefore does not apply here (docs/PERF.md).
 */
export async function authenticateExternalKey(
  db: DatabaseExecutor,
  key: string,
  pathAssistantId?: string,
): Promise<AuthenticatedExternalAssistant | null> {
  if (!isExternalKey(key)) return null;
  return authenticateLiveExternalAssistant(db, {
    via: "key",
    condition: and(
      eq(apikey.key, hashExternalKey(key)),
      // The plugin's own refusals: a disabled or expired key.
      sql`${apikey.enabled} IS NOT FALSE`,
      or(isNull(apikey.expiresAt), gt(apikey.expiresAt, sql`now()`)),
      pathAssistantId === undefined ? undefined : eq(userAgents.id, pathAssistantId),
    ),
  });
}

/**
 * The hint the server publishes when `authenticateExternalKey` reports a key's first contact: the
 * owner's assistant settings show that it is connected.
 */
export function externalAssistantFirstContactHint(userId: string): Committed<null> {
  return { result: null, hints: [{ audience: realtimeKeys.user(userId), domain: "agents" }] };
}

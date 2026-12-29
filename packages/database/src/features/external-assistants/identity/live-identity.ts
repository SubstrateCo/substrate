import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { activeActorCondition } from "../../../core/actors/access";
import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { apikey } from "../../../core/authentication/api-keys.schema";
import { user } from "../../../core/authentication/schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { AuthenticatedExternalAssistant } from "./repository";
import { and, eq, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

/** What every credential kind resolves to: `ExternalAssistantIdentity`. */
export const externalIdentityColumns = {
  assistantId: userAgents.id,
  userId: userAgents.userId,
  organizationId: userAgents.organizationId,
  actorEntityId: actors.entityId,
  // The connection row exists only for an agent of kind external, which has a provider.
  provider: sql<ExternalProvider>`${userAgents.provider}`,
  name: userAgents.name,
  disabledApps: userAgents.disabledApps,
};

/**
 * One read of a live assistant's identity: its agent of kind external, with its connection, is on
 * and not removed, and its actor is active, so
 * its owner is still a member (`activeActorCondition`). A credential kind adds its own columns,
 * joins and `condition`, so a key and an OAuth token resolve the same identity the same way.
 */
export function selectLiveExternalAssistant<Extra extends SelectedFields>(
  db: DatabaseExecutor,
  extra: Extra,
) {
  return db
    .select({ ...externalIdentityColumns, ...extra })
    .from(userAgents)
    .innerJoin(externalAssistants, eq(externalAssistants.userAgentId, userAgents.id))
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, userAgents.organizationId),
        eq(actors.userAgentId, userAgents.id),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, actors.organizationId),
        eq(entities.entityId, actors.entityId),
        isNull(entities.deletedAt),
      ),
    )
    .$dynamic();
}

/** The live-assistant condition of `selectLiveExternalAssistant`, with the caller's own. */
export function liveExternalAssistant(condition: SQL | undefined) {
  return and(
    eq(userAgents.enabled, true),
    isNull(userAgents.deletedAt),
    activeActorCondition(),
    condition,
  );
}

/**
 * How a credential names its assistant, with the credential's own conditions. `key`: the plugin
 * row the assistant binds (`api_key_id`), owned by the assistant's owner, is joined. `token`: the
 * assistant is named by the token's audience; nothing is joined.
 */
export interface ExternalCredentialMatch {
  via: "key" | "token";
  condition: SQL | undefined;
}

/**
 * Authenticates a call of either credential kind: one read of the live assistant, whose owner has
 * a verified email, then, at most once a minute, one guarded update of `last_seen_at`. The update
 * returns the previous value, so a first contact (NULL before) costs no further statement, and of
 * concurrent first calls only one sees it.
 */
export async function authenticateLiveExternalAssistant(
  db: DatabaseExecutor,
  match: ExternalCredentialMatch,
): Promise<AuthenticatedExternalAssistant | null> {
  let query = selectLiveExternalAssistant(db, {
    lastSeenAt: externalAssistants.lastSeenAt,
    apiKeyId: externalAssistants.apiKeyId,
    oauthConnectedAt: externalAssistants.oauthConnectedAt,
  }).innerJoin(user, and(eq(user.id, userAgents.userId), eq(user.emailVerified, true)));
  if (match.via === "key")
    query = query.innerJoin(
      apikey,
      and(eq(apikey.id, externalAssistants.apiKeyId), eq(apikey.referenceId, userAgents.userId)),
    );
  const [row] = await query.where(liveExternalAssistant(match.condition));
  if (!row) return null;
  const { lastSeenAt, apiKeyId, oauthConnectedAt, ...assistant } = row;
  const credential =
    match.via === "key" ? { apiKeyId: apiKeyId! } : { oauthConnectedAt: oauthConnectedAt! };
  const identity = { ...assistant, credential };
  if (lastSeenAt && Date.now() - lastSeenAt.getTime() < 60_000)
    return { ...identity, firstContact: false };
  const [seen] = await db
    .update(externalAssistants)
    .set({ lastSeenAt: sql`now()` })
    .where(
      and(
        eq(externalAssistants.userAgentId, identity.assistantId),
        or(
          isNull(externalAssistants.lastSeenAt),
          lt(externalAssistants.lastSeenAt, sql`now() - interval '1 minute'`),
        ),
      ),
    )
    .returning({ previous: sql<Date | null>`old.last_seen_at` });
  return { ...identity, firstContact: seen !== undefined && seen.previous === null };
}

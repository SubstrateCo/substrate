import { activeActorCondition } from "../../../core/actors/access";
import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import { apikey } from "../../../core/authentication/api-keys.schema";
import { user } from "../../../core/authentication/schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { AuthenticatedExternalAssistant } from "./repository";
import { and, eq, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

/** What every credential kind resolves to: `ExternalAssistantIdentity`. */
export const externalIdentityColumns = {
  assistantId: externalAssistants.id,
  userId: externalAssistants.userId,
  organizationId: externalAssistants.organizationId,
  actorEntityId: actors.entityId,
  provider: externalAssistants.provider,
  name: externalAssistants.name,
  disabledApps: externalAssistants.disabledApps,
};

/**
 * One read of a live assistant's identity: it is on and not removed, and its actor is active, so
 * its owner is still a member (`activeActorCondition`). A credential kind adds its own columns,
 * joins and `condition`, so a key and an OAuth token resolve the same identity the same way.
 */
export function selectLiveExternalAssistant<Extra extends SelectedFields>(
  db: DatabaseExecutor,
  extra: Extra,
) {
  return db
    .select({ ...externalIdentityColumns, ...extra })
    .from(externalAssistants)
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, externalAssistants.organizationId),
        eq(actors.externalAssistantId, externalAssistants.id),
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
    eq(externalAssistants.enabled, true),
    isNull(externalAssistants.deletedAt),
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
  }).innerJoin(user, and(eq(user.id, externalAssistants.userId), eq(user.emailVerified, true)));
  if (match.via === "key")
    query = query.innerJoin(
      apikey,
      and(
        eq(apikey.id, externalAssistants.apiKeyId),
        eq(apikey.referenceId, externalAssistants.userId),
      ),
    );
  const [row] = await query.where(liveExternalAssistant(match.condition));
  if (!row) return null;
  const { lastSeenAt, ...identity } = row;
  if (lastSeenAt && Date.now() - lastSeenAt.getTime() < 60_000)
    return { ...identity, firstContact: false };
  const [seen] = await db
    .update(externalAssistants)
    .set({ lastSeenAt: sql`now()` })
    .where(
      and(
        eq(externalAssistants.id, identity.assistantId),
        or(
          isNull(externalAssistants.lastSeenAt),
          lt(externalAssistants.lastSeenAt, sql`now() - interval '1 minute'`),
        ),
      ),
    )
    .returning({ previous: sql<Date | null>`old.last_seen_at` });
  return { ...identity, firstContact: seen !== undefined && seen.previous === null };
}

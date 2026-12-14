import { activeActorCondition } from "../../core/actors/access";
import { actorDisplayName } from "../../core/actors/display-name";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { connectedOrganizations } from "../../core/connections/access";
import { organizationConnections } from "../../core/connections/schema";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext, type ResolvedWorkspace } from "../../core/session/workspace";
import { AccessDeniedError } from "../../errors";
import { liveApprovedParticipant } from "../messaging/access";
import { messagingConversations, messagingParticipants } from "../messaging/schema";
import { meetingRings } from "./rings/rings.schema";
import { meetingCalls, meetingEndpoints } from "./schema";
import { and, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";

/** Runs meeting work in the caller's transaction or a new one, for a signed-in person. */
export interface MeetingSession {
  run: <T>(work: (tx: DatabaseExecutor) => Promise<T>) => Promise<T>;
  workspace: (tx: DatabaseExecutor) => Promise<ResolvedWorkspace>;
}

export function meetingSession(db: DatabaseExecutor, identity: SessionIdentity): MeetingSession {
  return {
    run: (work) => db.transaction(work),
    /** Agents do not join meetings. */
    workspace: async (tx: DatabaseExecutor) => {
      if (identity.actorEntityId) throw new AccessDeniedError();
      return workspaceContext(tx, identity);
    },
  };
}

export function resolvedMeetingSession(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  resolved: ResolvedWorkspace,
  inTransaction: boolean,
): MeetingSession {
  return {
    run: inTransaction ? (work) => work(db) : (work) => db.transaction(work),
    workspace: async () => {
      if (identity.actorEntityId) throw new AccessDeniedError();
      return resolved;
    },
  };
}

/**
 * Limits `meetingMembers` to the people a check needs: `actorIds`, and for a call (`callId`, or the
 * `liveCall` subquery) the people in it, its host, and the callers and targets of its pending
 * rings. A large channel then reads a few rows, not every participant.
 */
export interface MeetingMemberScope {
  actorIds?: string[];
  callId?: string;
  liveCall?: SQL;
}

function scopedActors({ actorIds = [], callId, liveCall }: MeetingMemberScope) {
  const parts: SQL[] = actorIds.map((actorId) => sql`SELECT ${actorId}::uuid`);
  const id = callId === undefined ? liveCall : sql`${callId}::uuid`;
  if (id) {
    parts.push(
      sql`SELECT ${meetingEndpoints.actorEntityId} FROM ${meetingEndpoints}
        WHERE ${meetingEndpoints.callId} = ${id} AND ${meetingEndpoints.endedAt} IS NULL`,
      sql`SELECT ${meetingCalls.hostActorEntityId} FROM ${meetingCalls} WHERE ${meetingCalls.id} = ${id}`,
      sql`SELECT ${meetingRings.callerActorEntityId} FROM ${meetingRings}
        WHERE ${meetingRings.callId} = ${id} AND ${meetingRings.state} = 'pending'`,
      sql`SELECT ${meetingRings.targetActorEntityId} FROM ${meetingRings}
        WHERE ${meetingRings.callId} = ${id} AND ${meetingRings.state} = 'pending'`,
    );
  }
  return sql`${messagingParticipants.actorEntityId} IN (${sql.join(parts, sql` UNION ALL `)})`;
}

/** The live call of a conversation or of one thread, as a subquery for `MeetingMemberScope`. */
export function liveCallId(conversationId: string, scopeThreadId?: string) {
  return sql`(SELECT ${meetingCalls.id} FROM ${meetingCalls}
    WHERE ${meetingCalls.conversationId} = ${conversationId} AND ${meetingCalls.endedAt} IS NULL
      AND ${scopeThreadId ? sql`${meetingCalls.scopeThreadId} = ${scopeThreadId}` : sql`${meetingCalls.scopeThreadId} IS NULL`})`;
}

/** Channel consent is necessary but does not replace global organization approval. */
export function meetingMembers(
  db: DatabaseExecutor,
  conversationId: string | undefined,
  scope?: MeetingMemberScope,
) {
  return db
    .select({
      conversationId: messagingConversations.id,
      actorId: actors.entityId,
      organizationId: actors.organizationId,
      userId: actors.userId,
      displayName: actorDisplayName().as("display_name"),
      image: user.image,
    })
    .from(messagingConversations)
    .innerJoin(
      messagingParticipants,
      eq(messagingParticipants.conversationId, messagingConversations.id),
    )
    .innerJoin(
      actors,
      and(
        eq(actors.entityId, messagingParticipants.actorEntityId),
        eq(actors.organizationId, messagingParticipants.organizationId),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.entityId, actors.entityId),
        eq(entities.organizationId, actors.organizationId),
      ),
    )
    .innerJoin(user, eq(user.id, actors.userId))
    .where(
      and(
        conversationId ? eq(messagingConversations.id, conversationId) : undefined,
        inArray(messagingConversations.kind, ["channel", "dm", "group"]),
        eq(actors.type, "human"),
        eq(user.emailVerified, true),
        activeActorCondition(),
        isNull(entities.deletedAt),
        scope ? scopedActors(scope) : undefined,
        liveApprovedParticipant(db),
        or(
          eq(actors.organizationId, messagingConversations.organizationId),
          exists(
            db
              .select({ id: organizationConnections.id })
              .from(organizationConnections)
              .where(
                connectedOrganizations(
                  messagingConversations.organizationId,
                  actors.organizationId,
                ),
              ),
          ),
        ),
      ),
    );
}

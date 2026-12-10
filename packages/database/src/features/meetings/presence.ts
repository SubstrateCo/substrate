import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../core/actors/schema";
import { effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { conversationName } from "../messaging/channel-record";
import { messagingConversations } from "../messaging/schema";
import { meetingCalls, meetingEndpoints } from "./schema";
import { and, desc, eq, exists, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

const endpointActors = alias(actors, "endpoint_actors");

function liveEndpointsOf(user: SQL | string) {
  return and(
    eq(endpointActors.organizationId, meetingEndpoints.actorOrganizationId),
    eq(endpointActors.entityId, meetingEndpoints.actorEntityId),
    eq(endpointActors.userId, user),
  );
}
const liveCall = and(eq(meetingCalls.id, meetingEndpoints.callId), isNull(meetingCalls.endedAt));

/**
 * Whether a person is in a call: one of their actors has a live endpoint in a live call. The
 * meeting sweep ends the endpoint of a client that stops its heartbeat, so this needs no lease.
 */
export function inCallCondition(db: DatabaseExecutor, user: SQL) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(meetingEndpoints)
      .innerJoin(endpointActors, liveEndpointsOf(user))
      .innerJoin(meetingCalls, liveCall)
      .where(isNull(meetingEndpoints.endedAt)),
  );
}

/** The people of `userIds` who are in a call now. */
export async function usersInCall(db: DatabaseExecutor, userIds: readonly string[]) {
  if (!userIds.length) return new Set<string>();
  const rows = await db
    .selectDistinct({ userId: endpointActors.userId })
    .from(meetingEndpoints)
    .innerJoin(
      endpointActors,
      and(
        eq(endpointActors.organizationId, meetingEndpoints.actorOrganizationId),
        eq(endpointActors.entityId, meetingEndpoints.actorEntityId),
        inArray(endpointActors.userId, [...userIds]),
      ),
    )
    .innerJoin(meetingCalls, liveCall)
    .where(isNull(meetingEndpoints.endedAt));
  return new Set(rows.flatMap(({ userId }) => (userId ? [userId] : [])));
}

/**
 * Tells presence that a person's endpoint started or ended, in the transaction that changed it.
 * Only the server hears it: presence reads again whether the person is in a call.
 */
export function hintCallPresence(db: DatabaseExecutor, userId: string) {
  effectsFor(db).hint({ audience: realtimeKeys.user(userId), domain: "presence-calls" });
}

/** `hintCallPresence` for the person of an endpoint. */
export async function hintEndpointPresence(
  db: DatabaseExecutor,
  endpoint: { actorOrganizationId: string; actorEntityId: string },
) {
  const [actor] = await db
    .select({ userId: actors.userId })
    .from(actors)
    .where(
      and(
        eq(actors.organizationId, endpoint.actorOrganizationId),
        eq(actors.entityId, endpoint.actorEntityId),
      ),
    );
  if (actor?.userId) hintCallPresence(db, actor.userId);
}

/**
 * The call a person is in now, from any of their actors: the most recently renewed live endpoint.
 * The caller decides what of it a viewer may see.
 */
export async function liveMeetingOf(db: DatabaseExecutor, userId: string) {
  const [row] = await db
    .select({
      callId: meetingCalls.id,
      conversationId: meetingCalls.conversationId,
      threadId: meetingCalls.scopeThreadId,
      kind: messagingConversations.kind,
      name: conversationName(),
      private: messagingConversations.private,
    })
    .from(meetingEndpoints)
    .innerJoin(endpointActors, liveEndpointsOf(userId))
    .innerJoin(meetingCalls, liveCall)
    .innerJoin(messagingConversations, eq(messagingConversations.id, meetingCalls.conversationId))
    .where(isNull(meetingEndpoints.endedAt))
    .orderBy(desc(meetingEndpoints.heartbeatAt))
    .limit(1);
  if (!row?.conversationId) return null;
  return { ...row, conversationId: row.conversationId };
}

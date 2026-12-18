import type {
  AgentPresenceView,
  TurnProgressState,
  TurnStatus,
} from "@substrate/contracts/agent-work";
import { activityThreadId } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { messagingMessages } from "../../messaging/schema";
import type { SessionRow } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { agentTurnSourceMessages, agentTurns } from "../turns/turns.schema";
import { queuedConversationPresence } from "./queued-presence";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";

const presenceStatuses = ["running", "waiting"] as const satisfies TurnStatus[];

/** Whether a turn in this status shows as presence to the readers of its conversations. */
export const isPresent = (status: TurnStatus): status is TurnProgressState =>
  status === "running" || status === "waiting";

/**
 * The agents that work in the conversation now, except the reader's own agents of the workspace
 * they view, which the owner views show. Live turns and queued batches use one statement each. The caller has
 * already checked that the reader can open the conversation. It returns only safe fields: no
 * turn, session, activity or request. Pending conversation batches add safe queued presence.
 */
export async function conversationPresence(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  conversationId: string,
): Promise<AgentPresenceView[]> {
  const anchor = db
    .select({
      message: sql`json_build_object('messageId', ${messagingMessages.id}, 'threadId', ${messagingMessages.threadId})`,
    })
    .from(agentTurnSourceMessages)
    .innerJoin(
      messagingMessages,
      and(
        eq(messagingMessages.conversationId, agentTurnSourceMessages.conversationId),
        eq(messagingMessages.id, agentTurnSourceMessages.messageId),
      ),
    )
    .where(
      and(
        eq(agentTurnSourceMessages.turnId, agentTurns.id),
        eq(agentTurnSourceMessages.conversationId, conversationId),
        isNull(messagingMessages.deletedAt),
      ),
    )
    .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
    .limit(1);
  const output = db
    .select({ message: sql`json_build_object('threadId', ${messagingMessages.threadId})` })
    .from(messagingMessages)
    .where(
      and(
        eq(messagingMessages.originTurnId, agentTurns.id),
        eq(messagingMessages.conversationId, conversationId),
        isNull(messagingMessages.deletedAt),
      ),
    )
    .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
    .limit(1);
  const input = db
    .select({ sourceRef: agentWorkItems.sourceRef })
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.turnId, agentTurns.id),
        eq(agentWorkItems.source, "owner_message"),
        sql`${agentWorkItems.sourceRef}->>'conversationId' = ${conversationId}`,
      ),
    )
    .orderBy(desc(agentWorkItems.createdAt), desc(agentWorkItems.id))
    .limit(1);
  const subscriptionInput = db
    .select({
      message: sql`json_build_object('messageId', ${messagingMessages.id}, 'threadId', ${messagingMessages.threadId})`,
    })
    .from(agentWorkItems)
    .innerJoin(
      messagingMessages,
      and(
        eq(messagingMessages.conversationId, conversationId),
        sql`${messagingMessages.id} = ANY(ARRAY(SELECT jsonb_array_elements_text(coalesce(${agentWorkItems.sourceRef}->'messageIds', '[]'::jsonb))::uuid))`,
        isNull(messagingMessages.deletedAt),
      ),
    )
    .where(
      and(
        eq(agentWorkItems.turnId, agentTurns.id),
        eq(agentWorkItems.source, "subscription_event"),
      ),
    )
    .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
    .limit(1);
  const rows = await db
    .select({
      actorId: actors.entityId,
      name: userAgents.name,
      avatar: sql<AgentAvatarCode>`${userAgents.avatarCode}`,
      status: agentTurns.status,
      threadId: sql<
        string | null
      >`CASE WHEN ${agentSessions.originConversationId} = ${conversationId}
        THEN ${agentSessions.originThreadId} ELSE ${agentSessions.destinationThreadId} END`,
      source: sql<{ messageId: string; threadId: string | null } | null>`(${anchor})`,
      output: sql<{ threadId: string | null } | null>`(${output})`,
      input: sql<{ threadId: string | null } | null>`(${input})`,
      subscriptionSource: sql<{
        messageId: string;
        threadId: string | null;
      } | null>`(${subscriptionInput})`,
    })
    .from(agentTurns)
    .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
    .innerJoin(userAgents, eq(userAgents.id, agentTurns.userAgentId))
    .innerJoin(
      actors,
      and(
        eq(actors.userAgentId, userAgents.id),
        eq(actors.organizationId, agentTurns.organizationId),
      ),
    )
    .where(
      and(
        inArray(agentTurns.status, [...presenceStatuses]),
        or(
          ne(agentTurns.ownerUserId, identity.userId),
          ne(agentTurns.organizationId, identity.organizationId),
        ),
        or(
          eq(agentSessions.originConversationId, conversationId),
          eq(agentSessions.destinationConversationId, conversationId),
          sql`exists (${subscriptionInput})`,
        ),
      ),
    )
    .orderBy(asc(agentTurns.createdAt), asc(agentTurns.id));
  // The query selects only these statuses; the guard narrows the type.
  const running = rows.flatMap(
    ({ actorId, name, avatar, status, threadId, source, output, input, subscriptionSource }) =>
      isPresent(status)
        ? [
            {
              agent: { actorId, name, avatar },
              anchorMessageId: source?.messageId ?? subscriptionSource?.messageId ?? null,
              threadId: activityThreadId(threadId, output, source ?? subscriptionSource ?? input),
              status,
            },
          ]
        : [],
  );
  return [...running, ...(await queuedConversationPresence(db, conversationId))];
}

type SessionPlaces = Pick<SessionRow, "originConversationId" | "destinationConversationId">;

/**
 * Tells the readers of each session's conversations that an agent's presence there changed. Call
 * it only when a turn entered, left or moved within running and waiting.
 */
export function hintPresence(db: DatabaseExecutor, sessions: Iterable<SessionPlaces | null>) {
  const conversations = new Set<string>();
  for (const session of sessions)
    for (const id of [session?.originConversationId, session?.destinationConversationId])
      if (id) conversations.add(id);
  for (const conversationId of conversations)
    effectsFor(db).hint({
      audience: realtimeKeys.conversation(conversationId),
      domain: "messaging",
      scope: "agent-presence",
      conversationId,
    });
}

/**
 * `hintPresence` for turns whose sessions the caller has not read: one read for all of them. Pass
 * only turns whose presence changed.
 */
export async function hintTurnPresence(
  db: DatabaseExecutor,
  turns: readonly Pick<typeof agentTurns.$inferSelect, "id" | "sessionId">[],
) {
  if (!turns.length) return;
  const places = await db
    .selectDistinct({
      originConversationId: agentSessions.originConversationId,
      destinationConversationId: agentSessions.destinationConversationId,
      sourceConversationId: agentSubscriptions.scopeConversationId,
    })
    .from(agentSessions)
    .leftJoin(
      agentWorkItems,
      and(
        eq(agentWorkItems.sessionId, agentSessions.id),
        inArray(
          agentWorkItems.turnId,
          turns.map((turn) => turn.id),
        ),
        eq(agentWorkItems.source, "subscription_event"),
      ),
    )
    .leftJoin(
      agentSubscriptions,
      sql`${agentWorkItems.sourceRef}->>'subscriptionId' = ${agentSubscriptions.id}::text`,
    )
    .where(inArray(agentSessions.id, [...new Set(turns.map((turn) => turn.sessionId))]));
  hintPresence(
    db,
    places.flatMap((place) => [
      place,
      { originConversationId: place.sourceConversationId, destinationConversationId: null },
    ]),
  );
}

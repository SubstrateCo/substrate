import {
  sessionKeys,
  subscriptionEarliestStart,
  type AgentPresenceView,
  type InboxSourceRef,
} from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { activeScopeActorCondition } from "../../../core/permissions/visibility";
import { visibleConversations } from "../../messaging/access";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { agentTurns } from "../turns/turns.schema";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

export function hintQueuedConversation(db: DatabaseExecutor, conversationId: string) {
  effectsFor(db).hint({
    audience: realtimeKeys.conversation(conversationId),
    domain: "messaging",
    scope: "agent-presence",
    conversationId,
  });
}

export async function hintQueuedSources(db: DatabaseExecutor, refs: readonly InboxSourceRef[]) {
  const ids = [
    ...new Set(
      refs.flatMap((ref) => (ref.source === "subscription_event" ? [ref.subscriptionId] : [])),
    ),
  ];
  if (!ids.length) return;
  const rows = await db
    .selectDistinct({ conversationId: agentSubscriptions.scopeConversationId })
    .from(agentSubscriptions)
    .where(inArray(agentSubscriptions.id, ids));
  for (const row of rows) if (row.conversationId) hintQueuedConversation(db, row.conversationId);
}

export function subscriptionSourceMessageOn(conversationId: string) {
  return and(
    eq(messagingMessages.conversationId, conversationId),
    sql`${messagingMessages.id} = ANY(ARRAY(SELECT jsonb_array_elements_text(coalesce(${agentWorkItems.sourceRef}->'messageIds', '[]'::jsonb))::uuid))`,
    isNull(messagingMessages.deletedAt),
  );
}

/** Public presence of admitted conversation batches, including the reader's own agent. */
export async function queuedConversationPresence(
  db: DatabaseExecutor,
  conversationId: string,
): Promise<AgentPresenceView[]> {
  const thread = sql`coalesce(${messagingMessages.threadId}, ${messagingMessages.id})`;
  const rows = await db
    .selectDistinctOn([agentWorkItems.userAgentId, thread], {
      actorId: agentWorkItems.agentActorEntityId,
      name: userAgents.name,
      avatar: sql<AgentAvatarCode>`${userAgents.avatarCode}`,
      anchorMessageId: messagingMessages.id,
      threadId: messagingMessages.threadId,
      availableAt: agentWorkItems.availableAt,
      burstFullAt: agentSubscriptions.burstFullAt,
    })
    .from(agentSubscriptions)
    .innerJoin(
      agentSessions,
      and(
        eq(agentSessions.userAgentId, agentSubscriptions.userAgentId),
        sql`${agentSessions.key} = ${sessionKeys.subscription("")} || ${agentSubscriptions.id}::text`,
      ),
    )
    .innerJoin(
      agentWorkItems,
      and(
        eq(agentWorkItems.sessionId, agentSessions.id),
        eq(agentWorkItems.userAgentId, agentSubscriptions.userAgentId),
        eq(agentWorkItems.source, "subscription_event"),
        sql`${agentWorkItems.sourceRef}->>'subscriptionId' = ${agentSubscriptions.id}::text`,
        sql`(${agentWorkItems.sourceRef}->>'revision')::integer = ${agentSubscriptions.revision}`,
        or(
          and(eq(agentWorkItems.status, "pending"), isNull(agentWorkItems.turnId)),
          and(
            eq(agentWorkItems.status, "submitted"),
            sql`exists (
            select 1 from ${agentTurns} assigned
            where assigned.id=${agentWorkItems.turnId} and assigned.status='assigned'
          )`,
          ),
        ),
        eq(agentWorkItems.held, false),
      ),
    )
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
    .innerJoin(messagingMessages, subscriptionSourceMessageOn(conversationId))
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingMessages.conversationId),
    )
    .where(
      and(
        eq(agentSubscriptions.scope, "conversation"),
        eq(agentSubscriptions.scopeConversationId, conversationId),
        eq(agentSubscriptions.status, "active"),
        or(isNull(agentSubscriptions.expiresAt), sql`${agentSubscriptions.expiresAt} > now()`),
        eq(userAgents.proactiveEnabled, true),
        activeScopeActorCondition({
          organizationId: agentWorkItems.organizationId,
          actorEntityId: agentWorkItems.agentActorEntityId,
        }),
        visibleConversations(db, {
          userId: agentWorkItems.ownerUserId,
          organizationId: agentWorkItems.organizationId,
        }),
      ),
    )
    .orderBy(
      agentWorkItems.userAgentId,
      thread,
      asc(agentWorkItems.availableAt),
      desc(messagingMessages.createdAt),
      desc(messagingMessages.id),
    );
  return rows.map(({ actorId, name, avatar, availableAt, burstFullAt, ...anchor }) => {
    const rateLimitedUntil = subscriptionEarliestStart("conversation", burstFullAt);
    const presence: AgentPresenceView = {
      agent: { actorId, name, avatar },
      ...anchor,
      status: "queued",
    };
    if (!rateLimitedUntil || rateLimitedUntil < availableAt)
      presence.availableAt = availableAt.toISOString();
    return presence;
  });
}

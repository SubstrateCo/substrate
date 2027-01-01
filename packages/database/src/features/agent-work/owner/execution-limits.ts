import type { AgentExecutionLimit } from "@substrate/contracts/agent-work";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../messaging/schema";
import { subscriptionBudgetHeld } from "../admission/activity";
import { collaborationHeld } from "../admission/collaboration";
import { hintPresence } from "../presence/presence";
import { sourceRefSql } from "../queue/source-ref-sql";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { agentTurns } from "../turns/turns.schema";
import { and, eq, isNotNull, isNull, sql, type SQLWrapper } from "drizzle-orm";

export async function refreshLimitWarnings(db: DatabaseExecutor, agentId: string) {
  const pending = await db
    .selectDistinct({
      originConversationId: agentSubscriptions.scopeConversationId,
      destinationConversationId: agentSubscriptions.destinationConversationId,
    })
    .from(agentWorkItems)
    .innerJoin(agentSubscriptions, eq(agentSubscriptions.id, agentWorkItems.subscriptionId))
    .where(
      and(
        eq(agentWorkItems.userAgentId, agentId),
        sql`${agentWorkItems.status} = 'pending'`,
        sql`${agentWorkItems.source} = 'subscription_event'`,
        isNotNull(agentWorkItems.goalTurnId),
        isNotNull(agentSubscriptions.automaticSlot),
      ),
    );
  hintPresence(db, pending);
}

type LimitIdentity = {
  userId: string | SQLWrapper;
  organizationId: string | SQLWrapper;
};

export function pendingReply(identity?: LimitIdentity) {
  return and(
    sql`${agentWorkItems.status} = 'pending'`,
    identity ? eq(agentWorkItems.ownerUserId, identity.userId) : undefined,
    identity ? eq(agentWorkItems.organizationId, identity.organizationId) : undefined,
    isNull(agentWorkItems.turnId),
    sql`${agentWorkItems.source} = 'subscription_event'`,
    sql`${agentWorkItems.agentHops} = 0`,
  );
}

// Only public thread follows have a shared warning. Private watches, timers and
// other work must never reveal their existence to a conversation reader.
type HeldReplyScope =
  | { kind: "conversation"; conversationId: string }
  | { kind: "owner"; identity: LimitIdentity }
  | {
      kind: "visible";
      conversationVisible: (conversation: typeof messagingConversations) => SQLWrapper;
    };

export function heldReplies(db: DatabaseExecutor, scope: HeldReplyScope) {
  const conversationId = scope.kind === "conversation" ? scope.conversationId : undefined;
  const identity = scope.kind === "owner" ? scope.identity : undefined;
  const conversationVisible = scope.kind === "visible" ? scope.conversationVisible : undefined;
  const conversation = conversationId ?? agentSubscriptions.scopeConversationId;
  return db
    .select({
      itemId: sql<string>`${agentWorkItems.id}`.as("itemId"),
      ownerId: sql<string>`${agentWorkItems.ownerUserId}`.as("ownerId"),
      organizationId: sql<string>`${agentWorkItems.organizationId}`.as("organizationId"),
      name: userAgents.name,
      userAgentId: userAgents.id,
      agentActorId: agentWorkItems.agentActorEntityId,
      createdAt: agentWorkItems.createdAt,
      conversationId: agentSubscriptions.scopeConversationId,
      threadId: agentSubscriptions.scopeThreadId,
      limits: sql<typeof userAgents.$inferSelect.executionLimits>`${userAgents.executionLimits}`.as(
        "limits",
      ),
      anchorMessageId: sql<string>`${messagingMessages.id}`.as("anchorMessageId"),
      starts: sql<number>`${agentTurns.goalStarts}`.as("starts"),
      tools: sql<number>`${agentTurns.goalToolCalls}`.as("tools"),
    })
    .from(agentWorkItems)
    .innerJoin(agentTurns, eq(agentTurns.id, agentWorkItems.goalTurnId))
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
    .innerJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
    .innerJoin(
      agentSubscriptions,
      and(
        eq(agentSubscriptions.userAgentId, userAgents.id),
        eq(agentSubscriptions.id, agentWorkItems.subscriptionId),
        conversationId ? eq(agentSubscriptions.scopeConversationId, conversationId) : undefined,
        isNotNull(agentSubscriptions.automaticSlot),
        sql`${agentSubscriptions.status} = 'active'`,
        eq(agentSubscriptions.revision, agentWorkItems.subscriptionRevision),
        sql`(${agentSubscriptions.expiresAt} is null or ${agentSubscriptions.expiresAt} > now())`,
      ),
    )
    .innerJoin(
      messagingParticipants,
      and(
        eq(messagingParticipants.conversationId, conversation),
        eq(messagingParticipants.actorEntityId, agentSubscriptions.agentActorEntityId),
        isNull(messagingParticipants.leftAt),
      ),
    )
    .innerJoin(
      messagingMessages,
      and(
        eq(messagingMessages.conversationId, conversation),
        eq(messagingMessages.threadId, agentSubscriptions.scopeThreadId),
        eq(messagingMessages.id, sourceRefSql.lastMessageIdUuid),
        isNull(messagingMessages.deletedAt),
      ),
    )
    .where(
      and(
        pendingReply(identity),
        sql`not ${collaborationHeld(agentWorkItems.collaborationRootTurnId)}`,
        sql`${userAgents.enabled} = true`,
        isNull(userAgents.deletedAt),
        subscriptionBudgetHeld(db, conversationVisible),
      ),
    );
}

export function executionWarnings(
  identity: SessionIdentity,
  rows: Awaited<ReturnType<typeof heldReplies>>,
) {
  return rows.map(
    ({ itemId, name, anchorMessageId, ownerId, organizationId, starts, tools, limits }) => {
      const warning: AgentExecutionLimit = { name, anchorMessageId };
      if (identity.userId !== ownerId || identity.organizationId !== organizationId) return warning;
      if (limits.starts !== null && starts >= limits.starts)
        warning.owner = { itemId, reason: "starts", limit: limits.starts };
      else if (limits.tools !== null && tools >= limits.tools)
        warning.owner = { itemId, reason: "tools", limit: limits.tools };
      else if (limits.minutes !== null)
        warning.owner = { itemId, reason: "minutes", limit: limits.minutes };
      return warning;
    },
  );
}

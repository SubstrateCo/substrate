import { actors } from "../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { agentWorkItems } from "../../agent-work/queue/work-items.schema";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { messagingMessages } from "../../messaging/schema";
import type { ServerTurn } from "../execution/turn";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";

/** Authority comes from current owner input, never a caller-supplied permission flag. */
export async function hasOwnerRequest(
  db: DatabaseExecutor,
  owner: SessionIdentity,
  turn: ServerTurn,
  after?: Date | null,
) {
  if (turn.review || turn.handoff) return false;
  const [input] = await db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .leftJoin(
      messagingMessages,
      sql`${messagingMessages.id} = case
        when ${inArray(agentWorkItems.source, ["owner_message", "thread_context"])}
        then (${agentWorkItems.sourceRef}->>'messageId')::uuid end`,
    )
    .leftJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
    .leftJoin(
      agentRequests,
      sql`${agentRequests.id} = case when ${agentWorkItems.source}='answer'
        then (${agentWorkItems.sourceRef}->>'requestId')::uuid end`,
    )
    .where(
      and(
        eq(agentWorkItems.turnId, turn.turnId),
        eq(agentWorkItems.sessionId, turn.sessionId),
        eq(agentWorkItems.userAgentId, turn.userAgentId),
        eq(agentWorkItems.ownerUserId, owner.userId),
        eq(agentWorkItems.organizationId, owner.organizationId),
        eq(agentWorkItems.held, false),
        inArray(agentWorkItems.status, ["submitted", "consumed"]),
        or(
          and(
            inArray(agentWorkItems.source, ["owner_message", "thread_context"]),
            eq(actors.type, "human"),
            eq(actors.userId, owner.userId),
            eq(actors.organizationId, owner.organizationId),
            isNull(messagingMessages.deletedAt),
            after
              ? sql`date_trunc('milliseconds', ${messagingMessages.createdAt}) > ${after.toISOString()}::timestamptz`
              : undefined,
          ),
          and(
            eq(agentWorkItems.source, "answer"),
            eq(agentRequests.ownerUserId, owner.userId),
            eq(agentRequests.organizationId, owner.organizationId),
            inArray(agentRequests.status, ["resolved", "delivered"]),
            after
              ? sql`date_trunc('milliseconds', ${agentRequests.resolvedAt}) > ${after.toISOString()}::timestamptz`
              : undefined,
          ),
        ),
      ),
    )
    .limit(1);
  return !!input;
}

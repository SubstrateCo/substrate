import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { visibleConversations } from "../../messaging/access";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../messaging/schema";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRequests } from "../requests/requests.schema";
import { agentTurns, agentTurnSourceMessages } from "../turns/turns.schema";
import { currentTaskScope } from "./task-scope";
import { and, eq, exists, gt, inArray, isNull, or, sql, type SQLWrapper } from "drizzle-orm";

/** Validate the live sender at publication. A pending decision may outlast its turn. */
export async function delegationOrigin(
  db: DatabaseExecutor,
  organizationId: string,
  actorId: string,
  turnId: string | null | undefined,
  now: Date,
  phase: "publish" | "decision" = "publish",
  requestId?: string | null,
) {
  if (!turnId) return null;
  // A saved report may publish after completion. Only its executing approval
  // transaction can use the completed sender, and only for a peer follow.
  const approvedReport = requestId
    ? exists(
        db
          .select({ id: agentRequests.id })
          .from(agentRequests)
          .where(
            and(
              eq(agentRequests.id, requestId),
              eq(agentRequests.turnId, turnId),
              eq(agentRequests.agentActorEntityId, actorId),
              eq(agentRequests.kind, "proposal"),
              eq(agentRequests.status, "executing"),
            ),
          ),
      )
    : sql`false`;
  const [sender] = await db
    .select({
      status: agentTurns.status,
      ownerUserId: agentTurns.ownerUserId,
      root: agentTurns.collaborationRootTurnId,
      goal: agentTurns.goalTurnId,
    })
    .from(agentTurns)
    .innerJoin(userAgents, eq(userAgents.id, agentTurns.userAgentId))
    .where(
      and(
        eq(agentTurns.id, turnId),
        eq(agentTurns.organizationId, organizationId),
        eq(agentTurns.agentActorEntityId, actorId),
        or(
          and(
            inArray(agentTurns.status, ["running", "waiting"]),
            eq(agentTurns.leaseDeviceId, userAgents.homeDeviceId),
            gt(agentTurns.leaseExpiresAt, now),
          ),
          and(
            eq(agentTurns.status, "completed"),
            phase === "decision" ? undefined : approvedReport,
          ),
        ),
        eq(agentTurns.handoff, false),
        sql`${agentTurns.interruption} is distinct from 'stop'`,
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
      ),
    );
  if (!sender) return null;
  const rootId = sender.root ?? sender.goal ?? turnId;
  const [root] = await db
    .select({
      ownerUserId: agentTurns.ownerUserId,
      // Keep the outer reference qualified in Drizzle's single-table selection.
      held: collaborationHeld(sql`${agentTurns}.${sql.identifier(agentTurns.id.name)}`),
    })
    .from(agentTurns)
    .where(
      and(
        eq(agentTurns.id, rootId),
        eq(agentTurns.organizationId, organizationId),
        eq(agentTurns.ownerUserId, sender.ownerUserId),
        phase === "decision" || sender.status === "completed"
          ? collaborationLive(db, agentTurns.id)
          : undefined,
        sql`${agentTurns.interruption} is distinct from 'stop'`,
        sql`${agentTurns.collaborationState} is distinct from 'stopped'`,
      ),
    );
  if (!root) return null;
  return {
    ownerUserId: root.ownerUserId,
    rootId,
    senderTurnId: turnId,
    held: root.held,
    approvedOnly: phase === "publish" && sender.status === "completed",
  };
}

export async function openCollaboration(
  db: DatabaseExecutor,
  origin: { rootId: string; senderTurnId: string },
) {
  await db
    .update(agentTurns)
    .set({ collaborationState: "active" })
    .where(and(eq(agentTurns.id, origin.rootId), isNull(agentTurns.collaborationState)));
  await db
    .update(agentTurns)
    .set({ collaborationRootTurnId: origin.rootId })
    .where(and(eq(agentTurns.id, origin.senderTurnId), isNull(agentTurns.collaborationRootTurnId)));
}

/** A held chain stays in the existing queue. New human input cannot refill it. */
export function collaborationHeld(rootId: SQLWrapper) {
  return sql<boolean>`exists (select 1 from ${agentTurns} chain
    where chain.id=${rootId} and (chain.collaboration_state = 'stopped'
      or (chain.collaboration_state='active' and chain.collaboration_steps >= chain.collaboration_limit)))`;
}

export function collaborationLive(
  db: DatabaseExecutor,
  rootId: SQLWrapper,
  conversationVisible?: (conversation: typeof messagingConversations) => SQLWrapper,
) {
  const visible =
    conversationVisible?.(messagingConversations) ??
    visibleConversations(db, {
      userId: sql`root.owner_user_id`,
      organizationId: sql`root.organization_id`,
    });
  return sql<boolean>`(${rootId} is null or exists (
    select 1 from ${agentTurns} root
    join ${userAgents} origin on origin.id=root.user_agent_id
    join ${agentSessions} original_session on original_session.id=root.session_id
    where root.id=${rootId} and (root.collaboration_state is null or (root.collaboration_state='active'
      and origin.enabled and origin.deleted_at is null
      and root.interruption is distinct from 'stop' and root.status <> 'cancelled'
      and root.reset_generation=original_session.reset_generation
       and original_session.status <> 'closed'
       and (original_session.origin_thread_id is null or exists (
         select 1 from ${messagingMessages} original
         where original.id=original_session.origin_thread_id and original.deleted_at is null
       ))
       and not exists (
         select 1 from ${agentTurnSourceMessages} source
         join ${messagingMessages} m on m.id=source.message_id
         where source.turn_id=root.id and m.deleted_at is not null
       )
      and ${currentTaskScope(sql`root.session_id`)}
      and (original_session.origin_conversation_id is null or exists (
        select 1 from ${messagingConversations} where ${messagingConversations.id}=original_session.origin_conversation_id
          and ${visible}
      )))
   )))`;
}

/** Recheck source visibility and sender ownership after queueing, not just at send time. */
export function liveDelegation(db: DatabaseExecutor) {
  return sql<boolean>`exists (
    select 1 from ${messagingMessages} m
    join ${agentTurns} sender on sender.id=m.origin_turn_id
    join ${userAgents} peer on peer.id=sender.user_agent_id
    where m.id=(${agentWorkItems.sourceRef}->>'messageId')::uuid
      and m.conversation_id=(${agentWorkItems.sourceRef}->>'conversationId')::uuid
      and m.thread_id is not distinct from (${agentWorkItems.sourceRef}->>'threadId')::uuid
      and m.deleted_at is null and sender.organization_id=${agentWorkItems.organizationId}
      and sender.agent_actor_entity_id=m.author_actor_entity_id
      and sender.owner_user_id=${agentWorkItems.ownerUserId}
      and sender.interruption is distinct from 'stop' and sender.status <> 'cancelled'
      and peer.enabled and peer.deleted_at is null
      and exists (select 1 from ${messagingParticipants} p
        where p.conversation_id=m.conversation_id and p.actor_entity_id=${agentWorkItems.agentActorEntityId}
        and p.left_at is null)
      and exists (select 1 from ${messagingConversations}
        where ${messagingConversations.id}=m.conversation_id and
        ${visibleConversations(db, {
          userId: sql`${agentWorkItems.ownerUserId}`,
          organizationId: sql`${agentWorkItems.organizationId}`,
        })})
  )`;
}

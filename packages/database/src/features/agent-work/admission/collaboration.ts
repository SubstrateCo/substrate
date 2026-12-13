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
import { agentTurns, agentTurnSourceMessages } from "../turns/turns.schema";
import { liveParent } from "./activity";
import { currentTaskScope } from "./task-scope";
import { and, eq, inArray, isNull, sql, type SQLWrapper } from "drizzle-orm";

/** Only a server-bound, live sender can pass its owner's work to a peer. */
export async function delegationOrigin(
  db: DatabaseExecutor,
  organizationId: string,
  actorId: string,
  turnId: string | null | undefined,
  now: Date,
) {
  if (!turnId) return null;
  const [sender] = await db
    .select({ turn: agentTurns })
    .from(agentTurns)
    .innerJoin(userAgents, eq(userAgents.id, agentTurns.userAgentId))
    .where(
      and(
        eq(agentTurns.id, turnId),
        eq(agentTurns.organizationId, organizationId),
        eq(agentTurns.agentActorEntityId, actorId),
        inArray(agentTurns.status, ["running", "waiting"]),
        eq(agentTurns.handoff, false),
        eq(agentTurns.leaseDeviceId, userAgents.homeDeviceId),
        sql`${agentTurns.leaseExpiresAt} > ${now.toISOString()}::timestamptz`,
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
      ),
    );
  if (!sender) return null;
  const rootId = sender.turn.collaborationRootTurnId ?? sender.turn.goalTurnId ?? sender.turn.id;
  const [root] = await db
    .select()
    .from(agentTurns)
    .where(
      and(
        eq(agentTurns.id, rootId),
        eq(agentTurns.organizationId, organizationId),
        eq(agentTurns.ownerUserId, sender.turn.ownerUserId),
        sql`${agentTurns.interruption} is distinct from 'stop'`,
        sql`${agentTurns.collaborationState} is distinct from 'stopped'`,
      ),
    );
  return root ? { ownerUserId: root.ownerUserId, rootId, senderTurnId: turnId } : null;
}

export async function openCollaboration(
  db: DatabaseExecutor,
  origin: NonNullable<Awaited<ReturnType<typeof delegationOrigin>>>,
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

export function collaborationLive(db: DatabaseExecutor, rootId: SQLWrapper) {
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
      and ${liveParent(sql`root.session_id`)}
      and ${currentTaskScope(sql`root.session_id`)}
      and (original_session.origin_conversation_id is null or exists (
        select 1 from ${messagingConversations} where ${messagingConversations.id}=original_session.origin_conversation_id
          and ${visibleConversations(db, { userId: sql`root.owner_user_id`, organizationId: sql`root.organization_id` })}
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

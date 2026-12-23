import { ownerRequestedSources, upkeepSources } from "@substrate/contracts/agent-work";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../messaging/schema";
import { invalidateUnstarted } from "../host/lifecycle/invalidation";
import { agentSessions } from "../queue/sessions.schema";
import { sourceRefSql } from "../queue/source-ref-sql";
import { agentWorkItems } from "../queue/work-items.schema";
import { objectBindingLive } from "../subscriptions/object-binding-live";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { agentTurns } from "../turns/turns.schema";
import { runWorkflow, step } from "../workflow";
import { collaborationHeld, collaborationLive, liveDelegation } from "./collaboration";
import { exhausted } from "./goal-budget";
import { currentTaskScope } from "./task-scope";
import {
  and,
  eq,
  exists,
  inArray,
  ne,
  notExists,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { Effect } from "effect";

type DeliveryPhase = "claim" | "start";

/** Matches `subscriptionPolicy` kinds with `optionalObservation: true` (`observation`, `completion_watch`). */
function optionalWatchPredicate() {
  return and(
    ne(agentSubscriptions.scope, "responsible"),
    eq(agentSubscriptions.standing, false),
    sql`${agentSubscriptions.automaticSlot} is null`,
  );
}

/** Discard only unsent observations. Never erase an obligation or ambiguous delivery. */
const discardObservationsEffect = Effect.fn("discardObservationsEffect")(function* (
  db: DatabaseExecutor,
  where: SQL | undefined,
) {
  const rows = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
    .innerJoin(
      agentSubscriptions,
      and(
        eq(agentSubscriptions.userAgentId, userAgents.id),
        eq(agentSubscriptions.id, sourceRefSql.subscriptionIdUuid),
      ),
    )
    .where(and(where, eq(agentWorkItems.source, "subscription_event"), optionalWatchPredicate()));
  yield* step(() =>
    invalidateUnstarted(db, inArray(agentWorkItems.id, rows), "observation_suppressed"),
  );
});

export function discardObservations(...args: Parameters<typeof discardObservationsEffect>) {
  return runWorkflow(discardObservationsEffect(...args));
}

const inferredReplyPredicate = and(
  inArray(agentWorkItems.source, ["owner_message", "agent_message"]),
  sql`${agentWorkItems.sourceRef}->>'reason' = 'inferred'`,
);

export function discardInferredReplies(db: DatabaseExecutor, agentId: string) {
  return invalidateUnstarted(
    db,
    and(eq(agentWorkItems.userAgentId, agentId), inferredReplyPredicate)!,
    "proactive_disabled",
  );
}

/** Subscriptions retain their live-source policy; routines only deliver prompts. */
export function liveParent(sessionId: SQLWrapper) {
  return sql<boolean>`exists (
    select 1 from ${agentSessions} parent
    where parent.id = ${sessionId} and parent.status <> 'closed' and not (
      (parent.kind = 'subscription' and not exists (
        select 1 from ${agentSubscriptions} w where 'subscription:' || w.id = parent.key
        and w.user_agent_id = parent.user_agent_id and w.status = 'active'
        and w.revision = parent.source_revision
        and (w.expires_at is null or w.expires_at > now())
      ))
    )
  )`;
}

/**
 * Follow automatic inputs only. A new assignment in a shared task session is
 * independent of timers set by a responsible-subscription turn in that session.
 */
export function automaticAncestors(turnId: SQLWrapper, sessionId: SQLWrapper, stopAtWake = false) {
  return sql`with recursive ancestors(id) as (
    select ${turnId}::uuid
    union
    select coalesce(i.source_ref->>'setInTurnId', i.source_ref->>'turnId', i.goal_turn_id::text)::uuid
    from ancestors a join ${agentWorkItems} i on i.turn_id=a.id
    where i.session_id=${sessionId} and i.source in ('self_wake','recovery','epoch')
      ${stopAtWake ? sql`and i.source<>'self_wake'` : sql``}
      and i.status in ('submitted','consumed','uncertain')
  )`;
}

export function activeLineage(turnId: SQLWrapper, sessionId: SQLWrapper) {
  return sql<boolean>`not exists (
    ${automaticAncestors(turnId, sessionId)}
    select 1 from ancestors a
    left join ${agentTurns} t on t.id=a.id and t.session_id=${sessionId}
    left join ${agentSessions} s on s.id=t.session_id
    where t.id is null or t.status in ('stopping','cancelled') or t.interruption='stop'
      or t.reset_generation<>s.reset_generation
      -- Recovery clears the new attempt's clock, but the prior attempt ran.
      or (t.started_at is null and t.recoveries=0)
      or exists (
        select 1 from ${agentWorkItems} input
        where input.turn_id=t.id and input.status in ('submitted','consumed','uncertain')
          and input.source='subscription_event' and not exists (
            select 1 from ${agentSubscriptions} w
            where w.id=(input.source_ref->>'subscriptionId')::uuid
              and w.user_agent_id=s.user_agent_id and w.organization_id=s.organization_id
              and w.status='active' and (w.expires_at is null or w.expires_at>now())
              and w.revision=coalesce((input.source_ref->>'revision')::integer,s.source_revision)
          )
      )
  )`;
}

/** Peer work keeps the original goal's controls, not its trigger's lifecycle. */
export function upstreamHeld(source: typeof agentWorkItems | typeof agentTurns) {
  return sql<boolean>`exists (
    select 1 from ${agentTurns} root join ${userAgents} origin on origin.id=root.user_agent_id
    join ${agentSessions} parent on parent.id=root.session_id
    where root.id=${source.goalTurnId} and root.organization_id=${source.organizationId}
      and root.session_id<>${source.sessionId} and (
        not origin.enabled or root.status in ('stopping','cancelled') or root.interruption='stop'
        or parent.status='closed'
        or not (${currentTaskScope(sql`root.session_id`)})
      )
  )`;
}

export function ownerRequestedItemPredicate() {
  const setupReview = and(
    eq(agentWorkItems.source, "subscription_review"),
    sql`${agentWorkItems.sourceRef}->>'reason' = 'setup'`,
  );
  return or(inArray(agentWorkItems.source, [...ownerRequestedSources]), setupReview);
}

/** Checks whether an automatic thread follow lost conversation membership or proactive authority. */
function peerFollowRevokedPredicate() {
  return sql`(
    ${agentSubscriptions.automaticSlot} is not null
    and (not exists (
      select 1 from ${messagingParticipants} p
      where p.conversation_id=${agentSubscriptions.scopeConversationId}
        and p.actor_entity_id=${agentSubscriptions.agentActorEntityId} and p.left_at is null
    ) or (not ${userAgents.proactiveEnabled} and (
      ${agentWorkItems.agentHops} > 0 or exists (
        select 1 from jsonb_array_elements_text(${agentWorkItems.sourceRef}->'messageIds') ids
        join ${messagingMessages} m on m.id=ids.value::uuid
        join ${actors} author on author.entity_id=m.author_actor_entity_id
        where author.user_id is distinct from ${agentWorkItems.ownerUserId}
      )
    )))
  )`;
}

/**
 * Checks whether a queued `subscription_event`'s underlying watch is still valid at this revision.
 * At `claim` phase, expired or missing subscriptions pass through so claim can explicitly drop them.
 */
function subscriptionWatchLivePredicate(db: DatabaseExecutor, phase: DeliveryPhase) {
  const sameWatch = and(
    eq(agentSubscriptions.userAgentId, agentWorkItems.userAgentId),
    eq(agentSubscriptions.organizationId, agentWorkItems.organizationId),
    eq(agentSubscriptions.id, sourceRefSql.subscriptionIdUuid),
  );
  return and(
    objectBindingLive(
      agentWorkItems.organizationId,
      agentWorkItems.agentActorEntityId,
      agentWorkItems.sourceRef,
    ),
    notExists(
      db
        .select({ id: agentSubscriptions.id })
        .from(agentSubscriptions)
        .where(
          and(
            sameWatch,
            or(
              eq(agentSubscriptions.status, "paused"),
              peerFollowRevokedPredicate(),
              ne(agentSubscriptions.revision, sourceRefSql.revision),
            ),
          ),
        ),
    ),
    phase === "start"
      ? exists(
          db
            .select({ id: agentSubscriptions.id })
            .from(agentSubscriptions)
            .where(
              and(
                sameWatch,
                eq(agentSubscriptions.status, "active"),
                sql`(${agentSubscriptions.expiresAt} is null or ${agentSubscriptions.expiresAt} > now())`,
              ),
            ),
        )
      : undefined,
  );
}

/** Checks whether a `self_wake`, `recovery`, or `epoch` item's parent session and lineage remain live. */
function continuationLineageHeldPredicate() {
  const parentTurn = sourceRefSql.lineageParentTurnIdText;
  return sql`${agentWorkItems.source} in ('self_wake','recovery','epoch') and (
    not (${liveParent(agentWorkItems.sessionId)}) or
    ((${agentWorkItems.source}<>'epoch' or ${parentTurn} is not null)
      and not (${activeLineage(parentTurn, agentWorkItems.sessionId)}))
  )`;
}

/** Same policy expression for the host and the owner's explanation of a queued input. */
export function attentionHold(db: DatabaseExecutor, phase: DeliveryPhase) {
  const requested = ownerRequestedItemPredicate();
  const upkeep = inArray(agentWorkItems.source, [...upkeepSources]);
  const watchLive = subscriptionWatchLivePredicate(db, phase);

  return sql<"background_paused" | "source_held" | "budget_held" | null>`case
    when not (${collaborationLive(db, agentWorkItems.collaborationRootTurnId)}) then 'source_held'
    when ${agentWorkItems.source}<>'thread_context' and ${agentWorkItems.collaborationRootTurnId} is not null
      and ${collaborationHeld(agentWorkItems.collaborationRootTurnId)} then 'budget_held'
    when ${agentWorkItems.source}='agent_message' and not (${liveDelegation(db)}) then 'source_held'
    when not (${currentTaskScope(agentWorkItems.sessionId)}) then 'source_held'
    when ${inferredReplyPredicate} and not ${userAgents.proactiveEnabled} then 'source_held'
    when ${requested} then null
    when ${desktopDevices.backgroundPaused} then 'background_paused'
    when ${upkeep} then null
    when ${agentWorkItems.goalTurnId} is not null and ${upstreamHeld(agentWorkItems)} then 'source_held'
    when ${agentWorkItems.source} <> 'routine' and ${exhausted(agentWorkItems.sessionId, agentWorkItems.goalTurnId)} then 'budget_held'
    when ${agentWorkItems.source} = 'subscription_event' and not (${watchLive}) then 'source_held'
    when ${continuationLineageHeldPredicate()} then 'source_held'
    else null end`;
}

/**
 * Equivalent to `attentionHold(db, "start") = 'budget_held'` for a queued `subscription_event`
 * item with a `goal_turn_id` that is not collaboration-held. Skips unreachable branches
 * (`liveDelegation`, `watchLive`, `continuationLineageHeld`) whose SQL would otherwise inflate
 * every `heldReplies` and `accountAttention` plan.
 */
export function subscriptionBudgetHeld(
  db: DatabaseExecutor,
  conversationVisible?: (conversation: typeof messagingConversations) => SQLWrapper,
) {
  return and(
    sql`not ${desktopDevices.backgroundPaused}`,
    exhausted(agentWorkItems.sessionId, agentWorkItems.goalTurnId),
    collaborationLive(db, agentWorkItems.collaborationRootTurnId, conversationVisible),
    currentTaskScope(agentWorkItems.sessionId),
    sql`not ${upstreamHeld(agentWorkItems)}`,
  )!;
}

export function deliverable(
  db: DatabaseExecutor,
  deviceId: string,
  phase: DeliveryPhase = "claim",
) {
  return exists(
    db
      .select({ id: userAgents.id })
      .from(userAgents)
      .innerJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
      .where(
        and(
          eq(userAgents.id, agentWorkItems.userAgentId),
          eq(desktopDevices.id, deviceId),
          eq(userAgents.enabled, true),
          sql`(${attentionHold(db, phase)}) is null`,
        ),
      ),
  );
}

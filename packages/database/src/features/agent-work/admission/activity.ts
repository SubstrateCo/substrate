import { userAgents } from "../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { messagingParticipants } from "../../messaging/schema";
import { invalidateUnstarted } from "../host/lifecycle/invalidation";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRoutines } from "../routines/routines.schema";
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

function optionalWatch() {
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
        sql`${agentSubscriptions.id} = (${agentWorkItems.sourceRef}->>'subscriptionId')::uuid`,
      ),
    )
    .where(and(where, eq(agentWorkItems.source, "subscription_event"), optionalWatch()));
  yield* step(() =>
    invalidateUnstarted(db, inArray(agentWorkItems.id, rows), "observation_suppressed"),
  );
});

export function discardObservations(...args: Parameters<typeof discardObservationsEffect>) {
  return runWorkflow(discardObservationsEffect(...args));
}

const inferredReply = and(
  inArray(agentWorkItems.source, ["owner_message", "agent_message"]),
  sql`${agentWorkItems.sourceRef}->>'reason' = 'inferred'`,
);

export function discardInferredReplies(db: DatabaseExecutor, agentId: string) {
  return invalidateUnstarted(
    db,
    and(eq(agentWorkItems.userAgentId, agentId), inferredReply)!,
    "proactive_disabled",
  );
}

/** Timers and recoveries must not outlive the source that authorized the session. */
export function liveParent(sessionId: SQLWrapper) {
  return sql<boolean>`exists (
    select 1 from ${agentSessions} parent
    where parent.id = ${sessionId} and parent.status <> 'closed' and not (
      (parent.kind = 'routine' and not exists (
        select 1 from ${agentRoutines} r where 'routine:' || r.id = parent.key
        and r.user_agent_id = parent.user_agent_id and r.enabled and r.revision = r.approved_revision
        and r.revision = parent.source_revision
        and (r.expires_at is null or r.expires_at > now())
      )) or (parent.kind = 'subscription' and not exists (
        select 1 from ${agentSubscriptions} w where 'subscription:' || w.id = parent.key
        and w.user_agent_id = parent.user_agent_id and w.status = 'active'
        and w.revision = parent.source_revision
        and (w.expires_at is null or w.expires_at > now())
      ))
    )
  )`;
}

/** Follow automatic inputs only. A new assignment in a shared task session is
 * independent of timers set by a responsible-subscription turn in that session. */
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
        select 1 from ${agentWorkItems} tick where tick.turn_id=t.id and tick.source='routine'
          and (tick.source_ref->>'revision')::integer is distinct from s.source_revision
      )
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

/** Peer activity may carry a goal from another agent. Evaluate the original
 * source under that agent's policy, not the receiving agent's policy. */
export function upstreamHeld(source: typeof agentWorkItems | typeof agentTurns) {
  return sql<boolean>`exists (
    select 1 from ${agentTurns} root join ${userAgents} origin on origin.id=root.user_agent_id
    where root.id=${source.goalTurnId} and root.organization_id=${source.organizationId}
      and root.session_id<>${source.sessionId} and (
        not origin.enabled or root.status in ('stopping','cancelled') or root.interruption='stop'
        or not (${liveParent(sql`root.session_id`)})
        or not (${currentTaskScope(sql`root.session_id`)})
      )
  )`;
}

/** Same policy expression for the host and the owner's explanation of a queued input. */
type DeliveryPhase = "claim" | "start";
export function attentionHold(db: DatabaseExecutor, phase: DeliveryPhase) {
  const setup = and(
    eq(agentWorkItems.source, "subscription_review"),
    sql`${agentWorkItems.sourceRef}->>'reason' = 'setup'`,
  );
  const requested = or(
    inArray(agentWorkItems.source, ["owner_message", "answer", "approval_result", "record_event"]),
    setup,
  );
  const upkeep = inArray(agentWorkItems.source, ["reflect", "subscription_review"]);
  const parentTurn = sql`coalesce(${agentWorkItems.sourceRef}->>'setInTurnId',
    ${agentWorkItems.sourceRef}->>'turnId', ${agentWorkItems.goalTurnId}::text)`;
  const sameWatch = and(
    eq(agentSubscriptions.userAgentId, agentWorkItems.userAgentId),
    eq(agentSubscriptions.organizationId, agentWorkItems.organizationId),
    sql`${agentSubscriptions.id} = (${agentWorkItems.sourceRef}->>'subscriptionId')::uuid`,
  );
  // Claim already drops expired or missing subscriptions. Let those reach its cleanup.
  const peerFollowRevoked = sql`(
    ${agentWorkItems.agentHops} > 0 and ${agentSubscriptions.automaticSlot} is not null
    and (not ${userAgents.proactiveEnabled} or not exists (
      select 1 from ${messagingParticipants} p
      where p.conversation_id=${agentSubscriptions.scopeConversationId}
        and p.actor_entity_id=${agentSubscriptions.agentActorEntityId} and p.left_at is null
    ))
  )`;
  const watch = and(
    notExists(
      db
        .select({ id: agentSubscriptions.id })
        .from(agentSubscriptions)
        .where(
          and(
            sameWatch,
            or(
              eq(agentSubscriptions.status, "paused"),
              peerFollowRevoked,
              sql`${agentSubscriptions.revision} <> (${agentWorkItems.sourceRef}->>'revision')::integer`,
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
  return sql<"background_paused" | "source_held" | "budget_held" | null>`case
    when not (${collaborationLive(db, agentWorkItems.collaborationRootTurnId)}) then 'source_held'
    when ${agentWorkItems.source}<>'thread_context' and ${agentWorkItems.collaborationRootTurnId} is not null
      and ${collaborationHeld(agentWorkItems.collaborationRootTurnId)} then 'budget_held'
    when ${agentWorkItems.source}='agent_message' and not (${liveDelegation(db)}) then 'source_held'
    when not (${currentTaskScope(agentWorkItems.sessionId)}) then 'source_held'
    when ${inferredReply} and not ${userAgents.proactiveEnabled} then 'source_held'
    when ${requested} then null
    when ${desktopDevices.backgroundPaused} then 'background_paused'
    when ${upkeep} then null
    when ${agentWorkItems.goalTurnId} is not null and ${upstreamHeld(agentWorkItems)} then 'source_held'
    when ${agentWorkItems.source} <> 'routine' and ${exhausted(agentWorkItems.sessionId, agentWorkItems.goalTurnId)} then 'budget_held'
    when ${agentWorkItems.source} = 'routine' and exists (
      select 1 from ${agentRoutines} r where r.id=(${agentWorkItems.sourceRef}->>'routineId')::uuid
      and r.user_agent_id=${agentWorkItems.userAgentId} and not r.enabled
    ) then 'source_held'
    when ${agentWorkItems.source} = 'subscription_event' and not (${watch}) then 'source_held'
    when ${agentWorkItems.source} in ('self_wake','recovery','epoch') and (
      not (${liveParent(agentWorkItems.sessionId)}) or
      ((${agentWorkItems.source}<>'epoch' or ${parentTurn} is not null)
        and not (${activeLineage(parentTurn, agentWorkItems.sessionId)}))
    ) then 'source_held'
    else null end`;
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

import { userAgents } from "../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { invalidateUnstarted } from "../host/lifecycle/invalidation";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRoutines } from "../routines/routines.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { exhausted } from "./goal-budget";
import { currentTaskScope } from "./task-scope";
import { and, eq, exists, inArray, ne, notExists, or, sql, type SQL } from "drizzle-orm";

function optionalWatch() {
  return and(
    ne(agentSubscriptions.scope, "responsible"),
    eq(agentSubscriptions.standing, false),
    sql`${agentSubscriptions.automaticSlot} is null`,
  );
}

/** Discard only unsent observations. Never erase an obligation or ambiguous delivery. */
export async function discardObservations(db: DatabaseExecutor, where: SQL | undefined) {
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
  await invalidateUnstarted(db, inArray(agentWorkItems.id, rows), "observation_suppressed");
}

/** Timers and recoveries must not outlive the source that authorized the session. */
export function liveParent(sessionId: SQL) {
  return sql<boolean>`not exists (
    select 1 from ${agentSessions} parent
    where parent.id = ${sessionId} and (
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
        and (w.standing or w.scope = 'responsible' or w.automatic_slot is not null or ${userAgents.activity} = 'proactive')
      ))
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
  const sameWatch = and(
    eq(agentSubscriptions.userAgentId, agentWorkItems.userAgentId),
    eq(agentSubscriptions.organizationId, agentWorkItems.organizationId),
    sql`${agentSubscriptions.id} = (${agentWorkItems.sourceRef}->>'subscriptionId')::uuid`,
  );
  // Claim already drops expired or missing subscriptions. Let those reach its cleanup.
  const watch = and(
    notExists(
      db
        .select({ id: agentSubscriptions.id })
        .from(agentSubscriptions)
        .where(and(sameWatch, eq(agentSubscriptions.status, "paused"))),
    ),
    or(
      eq(userAgents.activity, "proactive"),
      notExists(
        db
          .select({ id: agentSubscriptions.id })
          .from(agentSubscriptions)
          .where(and(sameWatch, optionalWatch())),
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
  return sql<"background_paused" | "activity_held" | "source_held" | "budget_held" | null>`case
    when not (${currentTaskScope(agentWorkItems.sessionId)}) then 'source_held'
    when ${requested} then null
    when ${desktopDevices.backgroundPaused} then 'background_paused'
    when ${upkeep} then null
    when ${userAgents.activity} = 'request' then 'activity_held'
    when ${agentWorkItems.source} <> 'routine' and ${exhausted(agentWorkItems.sessionId)} then 'budget_held'
    when ${agentWorkItems.source} = 'routine' and exists (
      select 1 from ${agentRoutines} r where r.id=(${agentWorkItems.sourceRef}->>'routineId')::uuid
      and r.user_agent_id=${agentWorkItems.userAgentId} and not r.enabled
    ) then 'source_held'
    when ${agentWorkItems.source} = 'subscription_event' and not (${watch}) then 'source_held'
    when ${agentWorkItems.source} in ('self_wake','recovery','epoch') and not (${liveParent(sql`${agentWorkItems.sessionId}`)}) then 'source_held'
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

import { inboxItemMachine, turnMachine } from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { permissionActorEntityId } from "../../../core/actors/access";
import { actors } from "../../../core/actors/schema";
import { entities } from "../../../core/entities/schema";
import { entityLinks } from "../../../core/links/schema";
import { member } from "../../../core/organizations/schema";
import { appEnabledCondition } from "../../../core/permissions/app-visibility";
import { entityGrants } from "../../../core/permissions/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { workspaceTasks } from "../../tasks/tasks.schema";
import { inStates } from "../machine-sql";
import { claimableStatuses, setItemStatusEffect } from "../queue/items";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { stopTurnsWorkflow } from "../turns/stop";
import { agentTurns } from "../turns/turns.schema";
import { runWorkflow, step } from "../workflow";
import { and, eq, inArray, isNull, notInArray, or, sql, type SQLWrapper } from "drizzle-orm";
import { Effect } from "effect";

export const hasTaskWork = sql<boolean>`entity_activity.entity_type = 'task' and exists (
  select 1 from ${agentSessions} s where s.organization_id=entity_activity.organization_id and s.kind='task'
  and (s.key='task:' || entity_activity.entity_id or exists (
    select 1 from ${entityLinks} l where l.organization_id=s.organization_id and l.relation_type='blocks'
    and l.source_entity_id=entity_activity.entity_id and s.key='task:' || l.target_entity_id
  ))
)`;

/** Recheck pending assignments when a blocker changes, even when the agent does
 * not watch the blocker. A reassignment must not revive old inputs if undone. */
const taskWorkChangedEffect = Effect.fn("taskWorkChangedEffect")(function* (
  ctx: RepositoryContext,
  events: readonly { hasTaskWork: boolean; entityId: string; action: string }[],
) {
  const ids = events.flatMap((event) =>
    event.hasTaskWork &&
    ["assignee_changed", "status_changed", "link_removed", "archived", "deleted"].includes(
      event.action,
    )
      ? [event.entityId]
      : [],
  );
  if (!ids.length) return;
  const organizationId = ctx.scope.organizationId;
  const tasks = workspaceTasks(organizationId);
  const relevant = yield* step(() =>
    ctx.db
      .select({
        id: agentSessions.id,
        owner: agentSessions.ownerUserId,
        completed: sql<boolean>`${tasks.status}='completed'`,
        revoked: sql<boolean>`(${entities.responsibleActorEntityId} is distinct from ${agentSessions.agentActorEntityId}
      or ${entities.deletedAt} is not null or ${entities.archivedAt} is not null or ${tasks.status} in ('completed','canceled'))`,
      })
      .from(agentSessions)
      .innerJoin(
        tasks,
        and(
          eq(tasks.organizationId, agentSessions.organizationId),
          sql`${agentSessions.key} = 'task:' || ${tasks.entityId}`,
        ),
      )
      .innerJoin(entities, eq(entities.entityId, tasks.entityId))
      .where(
        and(
          eq(agentSessions.organizationId, organizationId),
          eq(agentSessions.kind, "task"),
          sql`(${inArray(tasks.entityId, ids)} or ${tasks.entityId} in (select ${entityLinks.targetEntityId} from ${entityLinks} where ${entityLinks.organizationId}=${organizationId}
        and ${entityLinks.relationType}='blocks' and ${inArray(entityLinks.sourceEntityId, ids)}))`,
        ),
      ),
  );
  for (const session of relevant)
    ctx.effects.hint({
      audience: realtimeKeys.user(session.owner),
      domain: "agent-work",
      workOrganizationId: organizationId,
    });
  const revoked = relevant.flatMap((session) => (session.revoked ? [session.id] : []));
  if (!revoked.length) return;
  yield* stopTurnsWorkflow(ctx.db, inArray(agentTurns.sessionId, revoked), "stop");
  yield* step(() =>
    ctx.db
      .update(agentWorkItems)
      .set({ status: inboxItemMachine.events.drop.to, reason: "task_ended" })
      .where(
        and(
          inArray(agentWorkItems.sessionId, revoked),
          inArray(agentWorkItems.status, claimableStatuses),
          inStates(agentWorkItems.status, inboxItemMachine.from("drop")),
        ),
      ),
  );
  // A resolved wait must not block a later assignment. Leave ambiguous receipts
  // for reconciliation, even when the task itself is done.
  for (const completed of [true, false]) {
    const sessions = relevant
      .filter((s) => s.revoked && s.completed === completed)
      .map((s) => s.id);
    if (!sessions.length) continue;
    const event = completed ? "settleCompleted" : "settleCancelled";
    const settled = yield* step(() =>
      ctx.db
        .update(agentTurns)
        .set({
          status: turnMachine.events[event].to,
          attentionReason: null,
          error: null,
          finishedAt: new Date(),
        })
        .where(
          and(
            inArray(agentTurns.sessionId, sessions),
            inStates(agentTurns.status, turnMachine.from(event)),
            or(
              isNull(agentTurns.attentionReason),
              notInArray(agentTurns.attentionReason, ["unfinished_tool", "uncertain_input"]),
            ),
            sql`not exists (select 1 from ${agentWorkItems} i where i.turn_id=${agentTurns.id} and i.status='uncertain')`,
          ),
        )
        .returning({ id: agentTurns.id }),
    );
    if (!settled.length) continue;
    const held = yield* step(() =>
      ctx.db
        .select({ id: agentWorkItems.id })
        .from(agentWorkItems)
        .where(
          and(
            inArray(
              agentWorkItems.turnId,
              settled.map((row) => row.id),
            ),
            eq(agentWorkItems.status, "submitted"),
          ),
        ),
    );
    yield* setItemStatusEffect(
      ctx.db,
      held.map((row) => row.id),
      completed ? "consume" : "dismiss",
      { reason: "task_ended" },
    );
  }
});

export function taskWorkChanged(...args: Parameters<typeof taskWorkChangedEffect>) {
  return runWorkflow(taskWorkChangedEffect(...args));
}

/** A task session loses authority on reassignment, completion, removal or loss of project access. */
export function currentTaskScope(sessionId: SQLWrapper) {
  return sql<boolean>`not exists (
    select 1 from ${agentSessions} s where s.id = ${sessionId} and s.kind = 'task'
    and not exists (
      select 1 from ${entities} h
      where h.organization_id = s.organization_id and h.entity_id = split_part(s.key, ':', 2)::uuid
        and h.responsible_actor_entity_id = s.agent_actor_entity_id
        and h.deleted_at is null and h.archived_at is null and h.entity_type = 'task'
        and public.workspace_task_status(h.organization_id, h.entity_id) not in ('completed','canceled')
        and ${appEnabledCondition(sql`s.organization_id`, "tasks")}
        and exists (
          select 1 from ${entities} hc
          join ${entityGrants} g on g.organization_id = hc.organization_id and g.entity_id = hc.entity_id
          join ${actors} ra on ra.organization_id = g.organization_id and ra.entity_id = g.actor_entity_id
            and ra.type = 'human' and ra.disabled_at is null
          join ${member} rm on rm.organization_id = ra.organization_id and rm.user_id = ra.user_id
          where hc.organization_id = h.organization_id and hc.entity_id = h.access_entity_id
            and hc.deleted_at is null
            and g.actor_entity_id = ${permissionActorEntityId({
              organizationId: sql`s.organization_id`,
              actorEntityId: sql`s.agent_actor_entity_id`,
            })}
        )
        and not exists (
          select 1 from ${entityLinks} l join ${entities} bh
            on bh.organization_id = l.organization_id and bh.entity_id = l.source_entity_id
          where l.organization_id = s.organization_id and l.target_entity_id = h.entity_id
            and l.relation_type = 'blocks' and bh.deleted_at is null
            and (public.workspace_task_status(l.organization_id, l.source_entity_id) in ('completed','canceled')) is not true
        )
    )
  )`;
}

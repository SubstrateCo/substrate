import { type ActivityAction, type ActivityField } from "@substrate/contracts/activity";
import { policyForSubscription } from "@substrate/contracts/agent-work";
import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { actors } from "../../../../core/actors/schema";
import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { objectActivityHistory, type ObjectActivity } from "../../../../core/objects/events";
import type { entityActivity } from "../../../activity/schema";
import { objectCandidate } from "../../../objects/events/normalize";
import { tasks } from "../../../tasks/tasks.schema";
import { ownerDirectMessageEffect } from "../../admission/facts";
import { responsibleAgent } from "../../admission/record-events";
import { runWorkflow, step, type WorkFailure } from "../../workflow";
import { agentObjectBindings } from "../object-bindings.schema";
import { ensureResponsibleSubscription, type SubscriptionRow } from "../subscriptions";
import { agentSubscriptions } from "../subscriptions.schema";
import {
  admitSubscriptionMatchesEffect,
  candidates,
  eventAgentHopsEffect,
  groupMatches,
  subscriptionCovers,
  writerHeard,
  type EventWriter,
  type SubscriptionMatch,
} from "./match";
import { boundObjectEvents } from "./object-match";
import { and, eq, getTableName, sql } from "drizzle-orm";
import { DateTime, Effect } from "effect";

/** A written activity event, as the activity writer returns it. */
export type MatchedActivity = ObjectActivity & {
  id: string;
  action: ActivityAction;
  changedFields: ActivityField[];
  /** The agent the event made responsible for the record, when it is an assignment. */
  responsibleAgent: unknown;
  /** Whether an active subscription may cover the record, from `subscriptionColumns`. */
  subscribed: boolean;
  unchanged?: boolean;
  taskStatus?: TaskStatus | null;
};

/**
 * A column for the activity insert's RETURNING: whether any active subscription may cover the
 * written record. It is read in the insert itself, so a write that matches nothing costs no query.
 */
export function subscriptionColumns(activity: typeof entityActivity) {
  // Drizzle leaves column references unqualified in an insert's RETURNING; see responsibleColumns.
  const row = (column: string) => sql.raw(`"${getTableName(activity)}"."${column}"`);
  return {
    objectDefinitionBound: sql<boolean>`${row("entity_type")} = 'table' and ${row("action")} = 'updated' and exists (
      select 1 from ${agentObjectBindings} b where b.definition_organization_id = ${row("organization_id")}
        and b.definition_entity_id = ${row("entity_id")} and b.disabled_reason is null
    )`,
    taskStatus: sql<TaskStatus | null>`case when ${row("action")} = 'status_changed' and ${row("entity_type")} = 'task' then (
      select t.status from ${tasks} t where t.organization_id = ${row("organization_id")} and t.entity_id = ${row("entity_id")}
    ) end`,
    unchanged: sql<boolean>`${row("changes")} is not null and ${row("changes")}->'before' is not distinct from ${row("changes")}->'after'`,
    subscribed: sql<boolean>`EXISTS (
      SELECT 1 FROM ${entities} se
      JOIN ${agentSubscriptions} sub ON sub.organization_id = se.organization_id AND sub.status = 'active'
        AND (sub.scope_entity_id IN (se.entity_id, se.access_entity_id)
          OR (sub.scope = 'type' AND sub.entity_types ? se.entity_type::text)
          OR (sub.scope = 'responsible'
            AND sub.agent_actor_entity_id = se.responsible_actor_entity_id))
       WHERE se.organization_id = ${row("organization_id")} AND se.entity_id IN (${row("entity_id")}, ${row("related_entity_id")})
    )`,
  };
}

/**
 * The responsible subscription of each agent that an event just made responsible, created on
 * first use. Only a harness agent needs an existing direct conversation with its owner.
 */
const ensureAssigned = Effect.fn("ensureAssigned")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  events: MatchedActivity[],
  found: SubscriptionRow[],
) {
  const added: SubscriptionRow[] = [];
  const seen = new Set(
    found.flatMap((row) => (row.scope === "responsible" ? [row.agentActorEntityId] : [])),
  );
  for (const event of events) {
    const agent = responsibleAgent.safeParse(event.responsibleAgent);
    if (!agent.success || seen.has(agent.data.actorId)) continue;
    seen.add(agent.data.actorId);
    const conversationId =
      agent.data.kind === "harness"
        ? yield* ownerDirectMessageEffect(db, { ...agent.data, organizationId })
        : null;
    if (agent.data.kind === "harness" && !conversationId) continue;
    const row = yield* step(() =>
      ensureResponsibleSubscription(
        db,
        {
          organizationId,
          kind: agent.data.kind,
          userAgentId: agent.data.userAgentId,
          agentActorEntityId: agent.data.actorId,
          ownerUserId: agent.data.ownerUserId,
        },
        conversationId ? { conversationId, threadId: null } : undefined,
      ),
    );
    if (row?.status === "active") added.push(row);
  }
  return added;
});

async function writerOf(db: DatabaseExecutor, organizationId: string, actorEntityId: string) {
  const [actor] = await db
    .select({ type: actors.type })
    .from(actors)
    .where(and(eq(actors.organizationId, organizationId), eq(actors.entityId, actorEntityId)));
  return actor && ({ actorEntityId, kind: actor.type } satisfies EventWriter);
}

/**
 * Matches written activity events against the organization's subscriptions, in the writer's
 * transaction. `wakes` holds `userAgentId:activityId` for events that already woke that agent
 * through a record_event item, so they do not wake it twice. `writerTurnId` is the agent turn
 * that made the change, if any.
 */
export function matchActivities(
  ...args: Parameters<typeof matchWrittenActivities>
): Promise<RealtimeHint[]> {
  return runWorkflow(matchWrittenActivities(...args));
}

const matchWrittenActivities = Effect.fn("matchWrittenActivities")(function* (
  db: DatabaseExecutor,
  organizationId: string,
  writerActorEntityId: string,
  written: MatchedActivity[],
  wakes: ReadonlySet<string>,
  at?: Date,
  writerTurnId?: string,
): Effect.fn.Return<RealtimeHint[], WorkFailure> {
  const now = at ?? (yield* DateTime.nowAsDate);
  const events = written.filter(
    (event) =>
      (!event.unchanged || !!event.variantChange) &&
      objectActivityHistory(event).group !== null &&
      (event.action !== "updated" ||
        event.changedFields.length > 0 ||
        objectCandidate(event) !== null),
  );
  const assigned = events.some(
    (event) => responsibleAgent.safeParse(event.responsibleAgent).success,
  );
  if (!assigned && !events.some((event) => event.subscribed)) return [];
  const found: SubscriptionMatch["subscription"][] = yield* step(() =>
    candidates(
      db,
      organizationId,
      events.flatMap((event) => {
        const candidate = objectCandidate(event);
        return candidate ? [event, candidate] : [event];
      }),
    ),
  );
  found.push(...(yield* ensureAssigned(db, organizationId, events, found)));
  if (!found.length) return [];
  const writer = yield* step(() => writerOf(db, organizationId, writerActorEntityId));
  if (!writer) return [];
  const matches: SubscriptionMatch[] = [];
  for (const subscription of found) {
    if (!writerHeard(subscription, writer)) continue;
    const binding = subscription.objectBinding;
    if (binding) {
      const hits = yield* step(() => boundObjectEvents(db, subscription, binding, events, wakes));
      if (hits.length) matches.push({ subscription, events: hits });
      continue;
    }
    const policy = policyForSubscription(subscription);
    const hits = events.filter(
      (event) =>
        !event.objectOnly &&
        (event.action !== "updated" || event.changedFields.length > 0) &&
        (!policy.suppressWhenAddressed || !wakes.has(`${subscription.userAgentId}:${event.id}`)) &&
        (subscription.taskStatus === null ||
          (event.entityType === "task" &&
            event.action === "status_changed" &&
            event.taskStatus === subscription.taskStatus)) &&
        subscriptionCovers(subscription, event) &&
        groupMatches(
          subscription,
          objectActivityHistory(event).group,
          objectActivityHistory(event).changedFields,
        ),
    );
    if (hits.length)
      matches.push({
        subscription,
        events: hits.map((event) => ({
          activityId: event.id,
          entityId: event.entityId,
          entityType: event.entityType,
        })),
      });
  }
  if (!matches.length) return [];
  const hops = yield* eventAgentHopsEffect(db, writer, writerTurnId);
  return yield* admitSubscriptionMatchesEffect(db, organizationId, matches, now, hops);
});

import type { AgentKind } from "@substrate/contracts/agents";
import {
  entityTypes,
  recordTypes,
  type EntityType,
  type RecordType,
} from "@substrate/contracts/records";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { entityActivity } from "../../activity/schema";
import { deliverResponsibleToExternal } from "../../external-assistants/inbox/delivery";
import { admit, type RecordTrigger } from "./admission";
import { getTableName, sql } from "drizzle-orm";
import { z } from "zod";

/** The activity actions that can make an agent responsible: creation and each type's change. */
const responsibleActions = [
  "created",
  ...new Set(
    entityTypes.flatMap((type) => {
      const record: RecordType = recordTypes[type];
      return record.responsible ? [record.responsible.changed] : [];
    }),
  ),
];

/**
 * Columns for the activity insert's RETURNING: the agent now responsible for the record, of either
 * kind, and the user who made the change. They are read in the insert itself, so a write that
 * names no agent costs no extra query.
 */
export function responsibleColumns(activity: typeof entityActivity) {
  // Drizzle leaves column references unqualified in an insert's RETURNING, so the subqueries name
  // their tables with aliases and the inserted row by its table name.
  const row = (column: string) => sql.raw(`"${getTableName(activity)}"."${column}"`);
  const when = sql`${row("action")} IN (${sql.join(
    responsibleActions.map((action) => sql`${action}`),
    sql`, `,
  )})`;
  return {
    responsibleAgent: sql<unknown>`CASE WHEN ${when} THEN (
      SELECT json_build_object('kind', ua.kind, 'actorId', ra.entity_id, 'userAgentId', ua.id,
        'ownerUserId', ua.user_id, 'enabled', ua.enabled)
      FROM ${entities} re
      JOIN ${actors} ra ON ra.organization_id = re.organization_id
        AND ra.entity_id = re.responsible_actor_entity_id
      JOIN ${userAgents} ua ON ua.id = ra.user_agent_id AND ua.deleted_at IS NULL
      WHERE re.organization_id = ${row("organization_id")}
        AND re.entity_id = ${row("entity_id")} AND re.deleted_at IS NULL
    ) END`,
    changedByUserId: sql<string | null>`CASE WHEN ${when} THEN (
      SELECT ca.user_id FROM ${actors} ca
      WHERE ca.organization_id = ${row("organization_id")}
        AND ca.entity_id = ${row("actor_entity_id")}
    ) END`,
  };
}

/** The agent of either kind that `responsibleColumns` names, when the record now has one. */
export const responsibleAgent = z.object({
  kind: z.enum(["harness", "external"]),
  actorId: z.string(),
  userAgentId: z.string(),
  ownerUserId: z.string(),
});

/** A written activity event, with the responsible agent and changer `responsibleColumns` read. */
export type RecordedEvent = {
  id: string;
  entityId: string;
  entityType: EntityType;
  action: string;
  responsibleAgent: unknown;
  changedByUserId: string | null;
};

/**
 * The events that made an agent of either kind responsible for a record: the record's creation, or
 * its type's responsible change. Pure.
 */
function responsibleChanges(
  organizationId: string,
  actorEntityId: string,
  events: readonly RecordedEvent[],
): { kind: AgentKind; trigger: RecordTrigger }[] {
  return events.flatMap((event) => {
    const record: RecordType = recordTypes[event.entityType];
    const changed = record.responsible?.changed;
    if (changed === undefined || (event.action !== "created" && event.action !== changed))
      return [];
    const agent = responsibleAgent.safeParse(event.responsibleAgent);
    if (!agent.success) return [];
    const { kind, ...named } = agent.data;
    const trigger: RecordTrigger = {
      type: "record",
      organizationId,
      entity: { id: event.entityId, type: event.entityType },
      activityId: event.id,
      changedBy: event.changedByUserId
        ? { kind: "human", userId: event.changedByUserId }
        : { kind: "agent", actorEntityId },
      responsible: { ...named, organizationId },
    };
    return [{ kind, trigger }];
  });
}

/**
 * Gives work for each recorded event that made an agent responsible for a record. Who may give it
 * is the agents' rule (`decideOwnerWork`); the one branch by kind is where the work goes: admission
 * queues a harness agent's record_event item, the inbox takes an external agent's record_responsible
 * item. The activity writer calls this in the transaction that records the change.
 */
export async function admitResponsibleChanges(
  ctx: RepositoryContext,
  events: readonly RecordedEvent[],
) {
  const { organizationId, actorEntityId } = ctx.scope;
  const changes = responsibleChanges(organizationId, actorEntityId, events);
  const delivered = await deliverResponsibleToExternal(
    ctx.db,
    changes.flatMap((change) => (change.kind === "external" ? [change.trigger] : [])),
  );
  const triggers = changes.flatMap((change) => (change.kind === "harness" ? [change.trigger] : []));
  if (!triggers.length) return { items: [], delivered };
  const { items, hints } = await admit(ctx.db, triggers);
  for (const hint of hints) ctx.effects.hint(hint);
  return { items, delivered };
}

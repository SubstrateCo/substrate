import {
  entityTypes,
  recordTypes,
  type EntityType,
  type RecordType,
} from "@substrate/contracts/records";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { entityActivity } from "../../activity/schema";
import { deliverResponsibleToExternal } from "../../external-assistants/inbox/delivery";
import { admit, type AdmissionAgent } from "./admission";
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
 * Columns for the activity insert's RETURNING: the agent or external assistant now responsible for
 * the record and the user who made the change. They are read in the insert itself, so a write that names no agent
 * costs no extra query.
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
      SELECT json_build_object('actorId', ra.entity_id, 'userAgentId', ua.id,
        'ownerUserId', ua.user_id)
      FROM ${entities} re
      JOIN ${actors} ra ON ra.organization_id = re.organization_id
        AND ra.entity_id = re.responsible_actor_entity_id
      JOIN ${userAgents} ua ON ua.id = ra.user_agent_id AND ua.deleted_at IS NULL
      WHERE re.organization_id = ${row("organization_id")}
        AND re.entity_id = ${row("entity_id")} AND re.deleted_at IS NULL
    ) END`,
    responsibleAssistant: sql<unknown>`CASE WHEN ${when} THEN (
      SELECT json_build_object('assistantId', xa.id, 'actorId', xr.entity_id,
        'ownerUserId', xa.user_id, 'enabled', xa.enabled, 'deleted', xa.deleted_at IS NOT NULL)
      FROM ${entities} xe
      JOIN ${actors} xr ON xr.organization_id = xe.organization_id
        AND xr.entity_id = xe.responsible_actor_entity_id
      JOIN ${externalAssistants} xa ON xa.id = xr.external_assistant_id
      WHERE xe.organization_id = ${row("organization_id")}
        AND xe.entity_id = ${row("entity_id")} AND xe.deleted_at IS NULL
    ) END`,
    changedByUserId: sql<string | null>`CASE WHEN ${when} THEN (
      SELECT ca.user_id FROM ${actors} ca
      WHERE ca.organization_id = ${row("organization_id")}
        AND ca.entity_id = ${row("actor_entity_id")}
    ) END`,
  };
}

/** The agent that `responsibleColumns` names, when the record now has one. */
export const responsibleAgent = z.object({
  actorId: z.string(),
  userAgentId: z.string(),
  ownerUserId: z.string(),
});

type RecordedEvent = {
  id: string;
  entityId: string;
  entityType: EntityType;
  action: string;
  responsibleAgent: unknown;
  responsibleAssistant: unknown;
  changedByUserId: string | null;
};

/**
 * Admits a record_event item for each recorded event that made an agent responsible for a record:
 * the record's creation, or its type's responsible change. `decideAdmission` decides who wakes;
 * the activity writer calls this in the transaction that records the change.
 */
export async function admitResponsibleChanges(
  ctx: RepositoryContext,
  events: readonly RecordedEvent[],
) {
  const { organizationId, actorEntityId } = ctx.scope;
  const triggers = events.flatMap((event) => {
    const record: RecordType = recordTypes[event.entityType];
    const changed = record.responsible?.changed;
    if (changed === undefined || (event.action !== "created" && event.action !== changed))
      return [];
    const agent = responsibleAgent.safeParse(event.responsibleAgent);
    if (!agent.success) return [];
    const responsible: AdmissionAgent = { ...agent.data, organizationId };
    return [
      {
        type: "record" as const,
        organizationId,
        entity: { id: event.entityId, type: event.entityType },
        activityId: event.id,
        changedBy: event.changedByUserId
          ? { kind: "human" as const, userId: event.changedByUserId }
          : { kind: "agent" as const, actorEntityId },
        responsible,
      },
    ];
  });
  await deliverResponsibleToExternal(ctx, events);
  if (!triggers.length) return [];
  const { items, hints } = await admit(ctx.db, triggers);
  for (const hint of hints) ctx.effects.hint(hint);
  return items;
}

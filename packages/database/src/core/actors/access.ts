import { entities } from "../entities/schema";
import { member } from "../organizations/schema";
import type { ActorScope } from "../repository-context";
import { externalAssistants } from "./external-assistants.schema";
import { actors } from "./schema";
import { userAgents } from "./user-agents.schema";
import { and, eq, isNull, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export function activeActorCondition(
  actor: {
    [
      Key in
        | "disabledAt"
        | "type"
        | "organizationId"
        | "userId"
        | "userAgentId"
        | "externalAssistantId"
    ]: SQLWrapper;
  } = actors,
) {
  /** The owner of the actor's enabled user agent or external assistant. An actor has one at most. */
  const owner = (source: typeof userAgents | typeof externalAssistants, id: SQLWrapper) =>
    sql`(SELECT o.user_id FROM ${source} o WHERE o.id = ${id} AND o.organization_id = ${actor.organizationId} AND o.enabled AND o.deleted_at IS NULL)`;
  return and(
    isNull(actor.disabledAt),
    sql`(
      (${actor.type} = 'human' AND EXISTS (
        SELECT 1 FROM ${member} m
        WHERE m.organization_id = ${actor.organizationId} AND m.user_id = ${actor.userId}
      )) OR
      (${actor.type} = 'agent' AND EXISTS (
          SELECT 1 FROM ${member} m
          JOIN ${actors} h ON h.user_id = m.user_id AND h.organization_id = m.organization_id AND h.type = 'human'
          JOIN ${entities} e ON e.entity_id = h.entity_id AND e.organization_id = h.organization_id
          WHERE m.organization_id = ${actor.organizationId} AND m.user_id = COALESCE(${owner(userAgents, actor.userAgentId)}, ${owner(externalAssistants, actor.externalAssistantId)})
            AND h.disabled_at IS NULL AND e.deleted_at IS NULL
        )
      )
    )`,
  );
}

export function viewerActorJoins(scope: ActorScope, entityAlias: string) {
  const entity = alias(entities, entityAlias);
  return {
    entity,
    actorOn: and(
      eq(actors.organizationId, scope.organizationId),
      eq(actors.entityId, scope.actorEntityId),
    ),
    entityOn: and(
      eq(entity.organizationId, actors.organizationId),
      eq(entity.entityId, actors.entityId),
      isNull(entity.deletedAt),
    ),
  };
}

export function permissionActorEntityId(scope: {
  organizationId: string | SQLWrapper;
  actorEntityId: string | SQLWrapper;
}) {
  return sql`(SELECT CASE WHEN pa.type = 'agent' THEN ph.entity_id ELSE pa.entity_id END
    FROM ${actors} pa
    LEFT JOIN ${userAgents} pua ON pa.type = 'agent' AND pua.id = pa.user_agent_id
    LEFT JOIN ${externalAssistants} pea ON pa.type = 'agent' AND pea.id = pa.external_assistant_id
    LEFT JOIN ${actors} ph ON ph.organization_id = pa.organization_id
      AND ph.user_id = COALESCE(pua.user_id, pea.user_id) AND ph.type = 'human'
    WHERE pa.organization_id = ${scope.organizationId} AND pa.entity_id = ${scope.actorEntityId}::uuid)`;
}

/** An agent actor is visible to its owner and to the owner's own agents and assistants. */
export function visibleActorCondition(scope: ActorScope) {
  const viewerJoins = sql`JOIN ${actors} vv ON vv.organization_id = ${scope.organizationId}
      AND vv.entity_id = ${scope.actorEntityId}::uuid
    LEFT JOIN ${userAgents} vvua ON vvua.id = vv.user_agent_id
    LEFT JOIN ${externalAssistants} vvea ON vvea.id = vv.external_assistant_id`;
  const viewerUserId = sql`COALESCE(vv.user_id, vvua.user_id, vvea.user_id)`;
  return sql`(${actors.type} = 'human' OR EXISTS (
    SELECT 1 FROM ${userAgents} vua
    ${viewerJoins}
    WHERE vua.id = ${actors.userAgentId} AND vua.user_id = ${viewerUserId}
  ) OR EXISTS (
    SELECT 1 FROM ${externalAssistants} vea
    ${viewerJoins}
    WHERE vea.id = ${actors.externalAssistantId} AND vea.user_id = ${viewerUserId}
  ))`;
}

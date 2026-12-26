import type { TaskStatus } from "@substrate/contracts/tasks";

import { entities } from "../../../../core/entities/schema";
import type { entityActivity } from "../../../activity/schema";
import { messagingConversations } from "../../../messaging/schema";
import { workspaceTasks } from "../../../tasks/tasks.schema";
import { agentObjectBindings } from "../object-bindings.schema";
import { agentSubscriptions } from "../subscriptions.schema";
import { getTableName, sql } from "drizzle-orm";

/**
 * A column for the activity insert's RETURNING: whether any active subscription may cover the
 * written record. It is read in the insert itself, so a write that matches nothing costs no query.
 */
export function subscriptionColumns(activity: typeof entityActivity, organizationId: string) {
  const tasks = workspaceTasks(organizationId);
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

/** Read with the conversation so a message that no subscription hears costs no extra query. */
export function conversationSubscribed() {
  // Drizzle leaves column references unqualified in a one-table select; see subscriptionColumns.
  const id = sql.raw(`"${getTableName(messagingConversations)}"."id"`);
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${agentSubscriptions} sub
    WHERE sub.scope_conversation_id = ${id} AND sub.status = 'active'
      AND (sub.expires_at IS NULL OR sub.expires_at > now())
  )`;
}

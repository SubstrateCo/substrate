import { objectExtensionSchemas } from "../../../core/objects/extensions/schema";
import type { entityActivity } from "../../activity/schema";
import { getTableName, sql } from "drizzle-orm";

/** Read definition lineage in the same statement as the audit, before any consumer runs. */
export function objectEventColumns(activity: typeof entityActivity) {
  const row = (column: string) => sql.raw(`"${getTableName(activity)}"."${column}"`);
  return {
    relatedEntityId: activity.relatedEntityId,
    createdAt: activity.createdAt,
    changes: activity.changes,
    schemaRevision: sql<number | null>`coalesce((
      select os.revision from ${objectExtensionSchemas} os
      where os.organization_id=${row("organization_id")} and os.object_key=${row("entity_type")}
    ), 1)`,
  };
}

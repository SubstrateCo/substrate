import { objectExtensionSchemas } from "../../../core/objects/extensions/schema";
import type { entityActivity } from "../../activity/schema";
import { dataTables } from "../../tables/schema";
import { getTableName, sql } from "drizzle-orm";

/** Read definition lineage in the same statement as the audit, before any consumer runs. */
export function objectEventColumns(activity: typeof entityActivity) {
  const row = (column: string) => sql.raw(`"${getTableName(activity)}"."${column}"`);
  return {
    relatedEntityId: activity.relatedEntityId,
    createdAt: activity.createdAt,
    changes: activity.changes,
    schemaRevision: sql<
      number | null
    >`case when ${row("entity_type")} = 'table' and ${row("action")} in ('row_created','row_updated') then (
      select dt.schema_version from ${dataTables} dt where dt.organization_id = ${row("organization_id")} and dt.entity_id = ${row("entity_id")}
    ) else coalesce((
      select os.revision from ${objectExtensionSchemas} os
      where os.organization_id=${row("organization_id")} and os.object_key=${row("entity_type")}
    ), 1) end`,
  };
}

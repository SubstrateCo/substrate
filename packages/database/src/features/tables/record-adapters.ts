import type { RecordAdapters, StructureEdge } from "../context/records/adapter";
import { tableColumns, tableRowReferences, tableRows } from "./schema";
import { sql } from "drizzle-orm";

function referenceDetails(
  { organizationId, entityId }: { organizationId: string; entityId: string },
  incoming: boolean,
) {
  const id = incoming ? tableRowReferences.rowEntityId : tableRowReferences.referencedEntityId;
  const anchor = incoming ? tableRowReferences.referencedEntityId : tableRowReferences.rowEntityId;
  return sql`SELECT ${id} AS id, ${tableRowReferences.columnId}::text AS field_id,
      ${tableColumns.definition}->>${incoming ? "inverseName" : "name"} AS label,
      ${tableColumns.definition}->>'description' AS description,
      ${tableRowReferences.note} AS note, ${incoming ? "incoming" : "outgoing"}::text AS direction
    FROM ${tableRowReferences}
    JOIN ${tableColumns}
      ON ${tableColumns.organizationId} = ${tableRowReferences.organizationId}
      AND ${tableColumns.tableEntityId} = ${tableRowReferences.tableEntityId}
      AND ${tableColumns.id} = ${tableRowReferences.columnId}
    WHERE ${tableRowReferences.organizationId} = ${organizationId}
      AND ${anchor} = ${entityId}
      AND ${tableColumns.definition}->>'type' = 'record'
      AND coalesce((${tableColumns.definition}->>'retired')::boolean, false) = false`;
}

export const tableRecordAdapters = {
  table: {
    structure: [
      {
        relation: "row",
        ids: ({ organizationId, entityId }) => sql`SELECT ${tableRows.entityId} AS id
          FROM ${tableRows} WHERE ${tableRows.organizationId} = ${organizationId}
            AND ${tableRows.tableEntityId} = ${entityId}`,
      },
    ],
    contentSearch: "title_only",
  },
  table_row: {
    structure: [
      {
        relation: "table",
        ids: ({ organizationId, entityId }) => sql`SELECT ${tableRows.tableEntityId} AS id
          FROM ${tableRows} WHERE ${tableRows.organizationId} = ${organizationId}
            AND ${tableRows.entityId} = ${entityId}`,
      },
      {
        // The records that the row's record cells name.
        relation: "reference",
        details: (record) => referenceDetails(record, false),
      },
    ],
    contentSearch: "title_only",
  },
} as const satisfies Partial<RecordAdapters>;

/** The rows whose record cells name a record. Any record type can be named, so it applies to all. */
export const referencingRowsEdge: StructureEdge = {
  relation: "referenced_by_row",
  details: (record) => referenceDetails(record, true),
};

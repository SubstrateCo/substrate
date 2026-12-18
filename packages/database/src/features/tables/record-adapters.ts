import type { RecordAdapters, StructureEdge } from "../context/records/adapter";
import { tableRowReferences, tableRows } from "./schema";
import { sql } from "drizzle-orm";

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
        ids: ({ organizationId, entityId }) => sql`SELECT DISTINCT
            ${tableRowReferences.referencedEntityId} AS id
          FROM ${tableRowReferences} WHERE ${tableRowReferences.organizationId} = ${organizationId}
            AND ${tableRowReferences.rowEntityId} = ${entityId}`,
      },
    ],
    contentSearch: "title_only",
  },
} as const satisfies Partial<RecordAdapters>;

/** The rows whose record cells name a record. Any record type can be named, so it applies to all. */
export const referencingRowsEdge: StructureEdge = {
  relation: "referenced_by_row",
  ids: ({ organizationId, entityId }) => sql`SELECT DISTINCT ${tableRowReferences.rowEntityId} AS id
    FROM ${tableRowReferences} WHERE ${tableRowReferences.organizationId} = ${organizationId}
      AND ${tableRowReferences.referencedEntityId} = ${entityId}`,
};

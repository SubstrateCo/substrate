import { containsText } from "../../core/search/matching";
import type { RecordAdapters, StructureEdge } from "../context/records/adapter";
import { interfaceVersions, interfaces } from "./schema";
import { sql } from "drizzle-orm";

/** Dependencies are derived from the current definition, never copied into a second graph. */
export const interfaceRecordAdapters = {
  interface: {
    structure: [
      {
        relation: "source_table",
        ids: ({ organizationId, entityId }) => sql`SELECT DISTINCT (source->>'tableId')::uuid AS id
        FROM ${interfaces}
        JOIN ${interfaceVersions} ON ${interfaceVersions.organizationId} = ${interfaces.organizationId}
          AND ${interfaceVersions.interfaceEntityId} = ${interfaces.entityId}
          AND ${interfaceVersions.version} = ${interfaces.currentVersion}
        CROSS JOIN LATERAL jsonb_array_elements(${interfaceVersions.definition}->'sources') source
        WHERE ${interfaces.organizationId} = ${organizationId} AND ${interfaces.entityId} = ${entityId}`,
      },
    ],
    contentSearch: ({ organizationId, entityId }, { text }) => sql`EXISTS (
      SELECT 1 FROM ${interfaces} WHERE ${interfaces.organizationId} = ${organizationId}
        AND ${interfaces.entityId} = ${entityId} AND ${containsText(interfaces.description, text)}
    )`,
  },
} as const satisfies RecordAdapters<"interface">;

export const sourceInterfacesEdge: StructureEdge = {
  relation: "used_by_interface",
  ids: ({ organizationId, entityId }) => sql`SELECT ${interfaces.entityId} AS id
    FROM ${interfaces}
    JOIN ${interfaceVersions} ON ${interfaceVersions.organizationId} = ${interfaces.organizationId}
      AND ${interfaceVersions.interfaceEntityId} = ${interfaces.entityId}
      AND ${interfaceVersions.version} = ${interfaces.currentVersion}
    WHERE ${interfaces.organizationId} = ${organizationId}
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(${interfaceVersions.definition}->'sources') source
        WHERE source->>'tableId' = ${entityId})`,
};

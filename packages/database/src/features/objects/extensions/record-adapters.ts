import type { ExtensionObjectKey } from "../../../core/objects/extensions/definition";
import {
  objectExtensionReferences,
  objectExtensionSchemas,
} from "../../../core/objects/extensions/schema";
import type { StructureEdge } from "../../context/records/adapter";
import { sql } from "drizzle-orm";

export const activeExtensionReference = sql`EXISTS (
  SELECT 1 FROM ${objectExtensionSchemas}
  WHERE ${objectExtensionSchemas.organizationId} = ${objectExtensionReferences.organizationId}
    AND ${objectExtensionSchemas.objectKey} = ${objectExtensionReferences.objectKey}
    AND ${objectExtensionReferences.fieldId}::text <> ALL(${objectExtensionSchemas.retiredFieldIds})
)`;

/** Both directions use the cell join itself; no parallel entity_links are written. */
export function extensionReferencesEdge(objectKey: ExtensionObjectKey): StructureEdge {
  return {
    relation: "extension_reference",
    ids: ({ organizationId, entityId }) => sql`SELECT DISTINCT
      ${objectExtensionReferences.referencedEntityId} AS id
      FROM ${objectExtensionReferences}
      WHERE ${objectExtensionReferences.organizationId} = ${organizationId}
        AND ${objectExtensionReferences.objectKey} = ${objectKey}
        AND ${objectExtensionReferences.entityId} = ${entityId}
        AND ${activeExtensionReference}`,
  };
}

export const referencingExtensionsEdge: StructureEdge = {
  relation: "referenced_by_extension",
  ids: ({ organizationId, entityId }) => sql`SELECT DISTINCT
    ${objectExtensionReferences.entityId} AS id
    FROM ${objectExtensionReferences}
    WHERE ${objectExtensionReferences.organizationId} = ${organizationId}
      AND ${objectExtensionReferences.referencedEntityId} = ${entityId}
      AND ${activeExtensionReference}`,
};

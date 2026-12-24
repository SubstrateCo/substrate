import { entities } from "../../../core/entities/schema";
import type { ExtensionObjectKey } from "../../../core/objects/extensions/definition";
import {
  objectExtensionFields,
  objectExtensionReferences,
  objectExtensionSchemas,
} from "../../../core/objects/extensions/schema";
import type { StructureEdge } from "../../context/records/adapter";
import { sql } from "drizzle-orm";

/** Match scopedExtensionSchema against the source's current container, even on reverse edges. */
export const inScopeExtensionReference = sql`EXISTS (
  SELECT 1 FROM ${objectExtensionSchemas} s
  JOIN ${objectExtensionFields} f USING (organization_id, object_key)
  JOIN ${entities} source ON source.organization_id = f.organization_id
    AND source.entity_type = f.object_key AND source.entity_id = ${objectExtensionReferences.entityId}
  WHERE f.organization_id = ${objectExtensionReferences.organizationId}
    AND f.object_key = ${objectExtensionReferences.objectKey}
    AND f.field_id = ${objectExtensionReferences.fieldId}
    AND f.definition->'types'->>0 <> 'actor'
    AND f.field_id::text <> ALL(s.retired_field_ids)
    AND (f.owner NOT LIKE 'project-task:%'
      OR (f.object_key = 'task' AND f.owner = 'project-task:' || source.access_entity_id::text))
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
        AND ${inScopeExtensionReference}`,
  };
}

export const referencingExtensionsEdge: StructureEdge = {
  relation: "referenced_by_extension",
  ids: ({ organizationId, entityId }) => sql`SELECT DISTINCT
    ${objectExtensionReferences.entityId} AS id
    FROM ${objectExtensionReferences}
    WHERE ${objectExtensionReferences.organizationId} = ${organizationId}
      AND ${objectExtensionReferences.referencedEntityId} = ${entityId}
      AND ${inScopeExtensionReference}`,
};

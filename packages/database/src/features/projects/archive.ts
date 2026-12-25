import { entities } from "../../core/entities/schema";
import { sql, type SQLWrapper } from "drizzle-orm";

export const archivedProjectMessage = "Restore the project first.";

/** The entity in `entityId` is an archived project or belongs to one. */
export function inArchivedProject(organizationId: string | SQLWrapper, entityId: SQLWrapper) {
  return sql`EXISTS (SELECT 1 FROM ${entities} ae
    JOIN ${entities} ap ON ap.organization_id = ae.organization_id
      AND ap.entity_id = ae.access_entity_id AND ap.entity_type = 'project'
      AND ap.archived_at IS NOT NULL
    WHERE ae.organization_id = ${organizationId} AND ae.entity_id = ${entityId})`;
}

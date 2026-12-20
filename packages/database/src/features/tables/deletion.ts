import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { objectExtensionReferences } from "../../core/objects/extensions/schema";
import { dataTables, tableRowReferences } from "./schema";
import { and, eq, inArray } from "drizzle-orm";

/**
 * Removes a table's domain data after its authorized container deletion, in the same transaction.
 * Keep shared identities, grants, activity and provenance. Exact field targets keep their IDs:
 * a missing definition is unavailable, never a broad table-row target.
 */
export async function deleteTableDefinition(
  db: DatabaseExecutor,
  organizationId: string,
  tableId: string,
) {
  const owned = db
    .select({ id: entities.entityId })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.accessEntityId, tableId)));
  // Include already-deleted rows. Remove only the affected entries, not their cells or positions.
  await db
    .delete(tableRowReferences)
    .where(
      and(
        eq(tableRowReferences.organizationId, organizationId),
        inArray(tableRowReferences.referencedEntityId, owned),
      ),
    );
  await db
    .delete(objectExtensionReferences)
    .where(
      and(
        eq(objectExtensionReferences.organizationId, organizationId),
        inArray(objectExtensionReferences.referencedEntityId, owned),
      ),
    );
  // Columns, row values, actor cells and outgoing record cells are definition-owned cascades.
  await db
    .delete(dataTables)
    .where(and(eq(dataTables.organizationId, organizationId), eq(dataTables.entityId, tableId)));
}

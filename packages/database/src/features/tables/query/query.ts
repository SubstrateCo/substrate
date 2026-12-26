import type { QueryRows, TableColumn } from "@substrate/contracts/tables/input";

import { activeActorCondition, visibleActorCondition } from "../../../core/actors/access";
import { actorDisplayName } from "../../../core/actors/display-name";
import { actors } from "../../../core/actors/schema";
import { entities } from "../../../core/entities/schema";
import { resolveDynamicDefinition } from "../../../core/objects/dynamic/definition";
import {
  compileQuery as compileDynamicQuery,
  dynamicFieldBinding,
  textArray,
  type DynamicQueryStorage,
} from "../../../core/objects/dynamic/query";
import { entityAppsEnabled } from "../../../core/permissions/app-visibility";
import type { ActorScope } from "../../../core/repository-context";
import { referenceDefinition } from "../reference-definitions";
import { tableRowActors, tableRowReferences, tableRows } from "../schema";
import { tableStorage } from "../storage/rows";
import { sql } from "drizzle-orm";

/** Tables owns its typed storage and visibility rules; core only compiles the query. */
function tableQueryStorage(
  scope: ActorScope,
  tableId: string,
  columns: readonly TableColumn[],
): DynamicQueryStorage {
  return {
    values: tableStorage(scope.organizationId, tableId).values(columns),
    entityId: sql<string>`${tableRows.entityId}`,
    actorValue: (column) => sql`(SELECT min(ta.actor_entity_id::text) FROM ${tableRowActors} ta
      WHERE ta.organization_id = ${tableRows.organizationId} AND ta.table_entity_id = ${tableRows.tableEntityId}
        AND ta.row_entity_id = ${tableRows.entityId} AND ta.column_id = ${column.id})`,
    actorSort: (column) => {
      const name = actorDisplayName();
      return sql`(SELECT min(${name} COLLATE "C")
        FROM ${tableRowActors} INNER JOIN ${actors}
          ON ${actors.organizationId} = ${tableRowActors.organizationId} AND ${actors.entityId} = ${tableRowActors.actorEntityId}
        WHERE ${tableRowActors.organizationId} = ${tableRows.organizationId}
          AND ${tableRowActors.rowEntityId} = ${tableRows.entityId} AND ${tableRowActors.columnId} = ${column.id}
          AND ${activeActorCondition()} AND ${visibleActorCondition(scope)}) COLLATE "C"`;
    },
    actorMatch: (column, ids) => sql`EXISTS (SELECT 1 FROM ${tableRowActors}
      WHERE ${tableRowActors.organizationId} = ${tableRows.organizationId}
        AND ${tableRowActors.tableEntityId} = ${tableRows.tableEntityId}
        AND ${tableRowActors.rowEntityId} = ${tableRows.entityId}
        AND ${tableRowActors.columnId} = ${column.id}
        AND ${tableRowActors.actorEntityId} = ANY(${textArray(ids)}::uuid[]))`,
    // IDs are shown even for locked records. Filters still omit deleted and disabled targets.
    referencesRecord: (column, ids) => sql`EXISTS (SELECT 1 FROM ${tableRowReferences}
      JOIN ${entities} ON ${entities.organizationId} = ${tableRowReferences.organizationId}
        AND ${entities.entityId} = ${tableRowReferences.referencedEntityId} AND ${entities.deletedAt} IS NULL
        AND ${entityAppsEnabled(tableRows.organizationId, entities.entityType)}
      JOIN ${entities} ref_container ON ref_container.organization_id = ${entities.organizationId}
        AND ref_container.entity_id = ${entities.accessEntityId}
        AND ref_container.deleted_at IS NULL
      WHERE ${tableRowReferences.organizationId} = ${tableRows.organizationId}
        AND ${tableRowReferences.tableEntityId} = ${tableRows.tableEntityId}
        AND ${tableRowReferences.rowEntityId} = ${tableRows.entityId}
        AND ${tableRowReferences.columnId} = ${column.id}
        ${ids ? sql`AND ${tableRowReferences.referencedEntityId} = ANY(${textArray(ids)}::uuid[])` : sql``})`,
  };
}

export function resolveDefinition(
  columns: TableColumn[],
  schemaVersion: number,
  scope: ActorScope,
  tableId: string,
  primaryColumnId?: string | null,
  referenceTargets: ReadonlyMap<string, string | null> = new Map<string, string | null>([]),
) {
  const storage = tableQueryStorage(scope, tableId, columns);
  return resolveDynamicDefinition({
    organizationId: scope.organizationId,
    tableId,
    revision: schemaVersion,
    columns,
    primaryColumnId,
    binding: (column) => dynamicFieldBinding(column, storage),
    references: referenceDefinitions(columns, tableId, referenceTargets),
  });
}

function referenceDefinitions(
  columns: TableColumn[],
  tableId: string,
  targets: ReadonlyMap<string, string | null>,
) {
  return new Map(
    columns.flatMap((column) =>
      column.type === "record"
        ? [[column.id, referenceDefinition(tableId, column, targets.get(column.id))] as const]
        : [],
    ),
  );
}

export function compileQuery(
  columns: TableColumn[],
  schemaVersion: number,
  scope: ActorScope,
  input: QueryRows,
  referenceTargets: ReadonlyMap<string, string | null> = new Map<string, string | null>([]),
) {
  return compileDynamicQuery(
    columns,
    schemaVersion,
    scope,
    input,
    tableQueryStorage(scope, input.tableId, columns),
    referenceDefinitions(columns, input.tableId, referenceTargets),
  );
}

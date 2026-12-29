import type { EntityType } from "@substrate/contracts/records";
import { cellReferences, type RowCells, type TableColumn } from "@substrate/contracts/tables/input";

export interface LookupDependency {
  tableId?: string;
  entityTypes: EntityType[];
  recordIds: string[];
}

export interface LookupTarget {
  tableId?: string;
  entityType?: EntityType;
  recordIds?: string[];
}

export type WithLookupDependencies<T> = T & { lookupDependencies?: LookupDependency[] };

export function lookupReferences(columns: TableColumn[], visible?: ReadonlySet<string>) {
  const sources = new Set<string>();
  for (const column of columns) {
    if (column.type !== "lookup" || column.retired || (visible && !visible.has(column.id)))
      continue;
    sources.add(column.referenceFieldId);
  }
  if (!sources.size) return [];
  return columns.filter(
    (column): column is Extract<TableColumn, { type: "record" }> =>
      column.type === "record" && !column.retired && sources.has(column.id),
  );
}

export function lookupDependencies(
  columns: TableColumn[],
  rows: { values: RowCells }[],
  columnIds?: string[],
): LookupDependency[] {
  const visible = columnIds && new Set(columnIds);
  return lookupDependenciesFromReferences(lookupReferences(columns, visible), rows);
}

export function lookupDependenciesFromReferences(
  references: ReturnType<typeof lookupReferences>,
  rows: { values: RowCells }[],
): LookupDependency[] {
  return references.map((reference) => ({
    tableId: reference.targetTableId,
    entityTypes: reference.targetTableId ? ["table_row"] : reference.types,
    // Keep unavailable references too: access or app changes may make their values visible again.
    recordIds: [
      ...new Set(
        rows.flatMap((row) =>
          cellReferences(row.values[reference.id]).map((record) => record.entityId),
        ),
      ),
    ],
  }));
}

export function matchesLookup(dependencies: readonly LookupDependency[], target: LookupTarget) {
  const recordIds = target.recordIds;
  return dependencies.some(
    (dependency) =>
      (!target.tableId || dependency.tableId === target.tableId) &&
      (!target.entityType || dependency.entityTypes.includes(target.entityType)) &&
      (!recordIds || dependency.recordIds.some((id) => recordIds.includes(id))),
  );
}

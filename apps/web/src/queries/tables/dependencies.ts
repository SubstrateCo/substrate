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

export function lookupReferences(columns: TableColumn[], columnIds?: string[]) {
  return columns.flatMap((column) => {
    if (column.type !== "lookup" || column.retired || (columnIds && !columnIds.includes(column.id)))
      return [];
    const reference = columns.find((candidate) => candidate.id === column.referenceFieldId);
    return reference?.type === "record" && !reference.retired ? [reference] : [];
  });
}

export function lookupDependencies(
  columns: TableColumn[],
  rows: { values: RowCells }[],
  columnIds?: string[],
): LookupDependency[] {
  return lookupDependenciesFromReferences(lookupReferences(columns, columnIds), rows);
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

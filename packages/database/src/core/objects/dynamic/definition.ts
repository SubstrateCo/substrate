import {
  canTitleRows,
  validateCellValue,
  type CellValue,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { ValidationError } from "../../../errors";
import { defineObject, resolveObjectFields, type FieldBinding, type ObjectField } from "../index";
import { primaryColumn, rowTitle } from "./titles";

export interface DynamicReferenceDefinition {
  fieldId: string;
  owner: { type: "workspace"; tableId: string };
  cardinality: "one" | "many";
  target:
    | { type: "entities"; types: Extract<TableColumn, { type: "record" }>["types"] }
    | { type: "table"; tableId: string };
  inverse: "referenced_by_row";
  inverseName?: string;
}

function fieldOperations(column: TableColumn): ObjectField["operations"] {
  if (column.type === "lookup") return ["read"];
  if (column.type === "record") return ["read", "write", "filter"];
  return ["read", "write", "filter", "sort"];
}

/** Resolve catalog fields directly. Storage bindings come only from the composing repository. */
export function resolveDynamicDefinition(input: {
  organizationId: string;
  tableId: string;
  revision: number;
  columns: TableColumn[];
  primaryColumnId?: string | null;
  binding: (column: TableColumn) => FieldBinding<CellValue>;
  references?: ReadonlyMap<string, DynamicReferenceDefinition>;
}) {
  primaryColumn(input.columns, input.primaryColumnId ?? null);
  const definition = defineObject({
    organizationId: input.organizationId,
    identity: { kind: "table", tableId: input.tableId },
    revision: input.revision,
    primaryFieldId: input.primaryColumnId ?? undefined,
    fields: resolveObjectFields(
      input.columns
        .filter((column) => !column.retired)
        .map((column): readonly [string, ObjectField<CellValue>] => [
          column.id,
          {
            owner: input.organizationId,
            label: column.name,
            description: column.description,
            type: column.type,
            cardinality:
              column.type === "multi_select" ||
              ((column.type === "actor" || column.type === "record") && column.multiple)
                ? "many"
                : "one",
            operations: fieldOperations(column),
            codec: {
              parse(value) {
                try {
                  // SAFETY: validateCellValue validates every branch with its runtime schema.
                  // The cast only adapts its input signature; no value bypasses parsing.
                  return validateCellValue(column, value as CellValue);
                } catch {
                  throw new ValidationError(
                    `Invalid value for "${column.name}" (${column.type}). Read the column definition and correct this cell.`,
                  );
                }
              },
              equals: (before, after) => JSON.stringify(before) === JSON.stringify(after),
            },
            binding: input.binding(column),
            reference: input.references?.get(column.id),
            title: canTitleRows(column) ? (value) => rowTitle(column, value) : undefined,
          },
        ]),
    ),
  });
  return {
    ...definition,
    references: input.references ?? new Map<string, DynamicReferenceDefinition>(),
  };
}

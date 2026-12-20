import type { RowValues, TableColumn } from "@substrate/contracts/tables/input";

import { ValidationError } from "../../../errors";
import { detectObjectChanges, normalizeObjectPatch, type ObjectDefinition } from "../index";

export function validateValues(definition: ObjectDefinition, values: RowValues): RowValues {
  for (const id of Object.keys(values))
    if (!Object.hasOwn(definition.fields, id))
      throw new ValidationError(`Column ${id} is not in this table. Reload its schema.`);
  // SAFETY: Callers supply resolved dynamic definitions whose codecs return validated CellValues.
  // Normalization omits undefined entries, so every retained value satisfies RowValues.
  return normalizeObjectPatch(definition, values) as RowValues;
}

/** Only changed cells are included. Missing cells stay absent on their side of the diff. */
export function changedCells(definition: ObjectDefinition, before: RowValues, after: RowValues) {
  const changed = detectObjectChanges(definition, before, after).map((change) => change.fieldId);
  const side = (values: RowValues) => {
    const kept: RowValues = {};
    for (const id of changed) {
      const value = values[id];
      if (value !== undefined) kept[id] = value;
    }
    return kept;
  };
  return { before: side(before), after: side(after) };
}

export function validateColumnChanges(before: TableColumn[], columns: TableColumn[]) {
  const byId = new Map(columns.map((column) => [column.id, column]));
  for (const old of before) {
    const next = byId.get(old.id);
    if (!next || next.type !== old.type)
      throw new ValidationError(
        "Existing columns cannot be removed or change type. Add a new column instead.",
      );
    const oldOptions = old.type === "select" || old.type === "multi_select" ? old.options : [];
    const nextOptions = next.type === "select" || next.type === "multi_select" ? next.options : [];
    if (oldOptions.some((option) => !nextOptions.some((item) => item.id === option.id)))
      throw new ValidationError(
        "Existing options cannot be removed. Rename them or add new options.",
      );
    if (old.type === "actor" && next.type === "actor") {
      if (old.multiple && !next.multiple)
        throw new ValidationError(
          "A multiple-assignee column cannot be narrowed to a single assignee.",
        );
    }
    if (old.type === "record" && next.type === "record") {
      if (old.multiple && !next.multiple)
        throw new ValidationError(
          "A multiple-record column cannot be narrowed to a single record.",
        );
    }
  }
}

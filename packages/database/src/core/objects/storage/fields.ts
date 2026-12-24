import type { RowValues } from "@substrate/contracts/tables/input";

import { ValidationError } from "../../../errors";
import type { ExtensionColumn } from "../extensions/types";
import { scalarColumn } from "./columns";
import { is, SQL, sql } from "drizzle-orm";

function scalarFields(fields: readonly ExtensionColumn[]) {
  const seen = new Set<string>();
  return fields.flatMap((field) => {
    if (field.type === "record") return [];
    const column = scalarColumn(field);
    if (!is(column.type, SQL)) throw new ValidationError("Unsupported workspace field type.");
    // UUIDs differing only in case map to the same physical column.
    const id = field.id.toLowerCase();
    if (seen.has(id)) throw new ValidationError("Duplicate workspace field column.");
    seen.add(id);
    return [{ field, column }];
  });
}

/** The caller selects the workspace schema in FROM and leaves the table unaliased. */
export function workspaceValues(
  _organizationId: string,
  key: "task" | "project",
  fields: readonly ExtensionColumn[],
): SQL<RowValues> {
  const table = sql.identifier(key === "task" ? "tasks" : "projects");
  const pairs = scalarFields(fields).map(({ field, column }) => {
    const cell = sql`${table}.${column.name}`;
    const value =
      field.type === "datetime"
        ? sql`to_char(${cell} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
        : cell;
    return sql`${field.id}::text, ${value}`;
  });
  return sql<RowValues>`jsonb_strip_nulls(jsonb_build_object(${sql.join(pairs, sql`, `)}))`;
}

/** Replace the supplied scalar cells. Skip the UPDATE for an empty assignment list. */
export function workspaceAssignments(fields: readonly ExtensionColumn[], values: RowValues): SQL {
  const assignments = scalarFields(fields).map(
    ({ field, column }) => sql`${column.name} = ${column.value(values[field.id] ?? null)}`,
  );
  return sql.join(assignments, sql`, `);
}

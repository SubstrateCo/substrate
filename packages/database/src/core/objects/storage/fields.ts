import type { RowValues } from "@substrate/contracts/objects/fields";

import type { ExtensionColumn } from "../extensions/types";
import { scalarColumn } from "./columns";
import { planWorkspaceFields, workspaceObjectTable, type WorkspaceObject } from "./migrations/plan";
import { sql, type SQL } from "drizzle-orm";

/** The caller selects the workspace schema in FROM and leaves the table unaliased. */
export function workspaceValues(
  organizationId: string,
  key: WorkspaceObject,
  fields: readonly ExtensionColumn[],
): SQL<RowValues> {
  const table = workspaceObjectTable(organizationId, key);
  const pairs = planWorkspaceFields(fields).map(({ field }) => {
    const cell = sql`${table}.${scalarColumn(field).name}`;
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
  const assignments = planWorkspaceFields(fields).map(({ field }) => {
    const column = scalarColumn(field);
    return sql`${column.name} = ${column.value(values[field.id] ?? null)}`;
  });
  return sql.join(assignments, sql`, `);
}

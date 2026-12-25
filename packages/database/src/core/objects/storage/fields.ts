import type { RowValues } from "@substrate/contracts/objects/fields";

import type { ExtensionColumn } from "../extensions/types";
import { planWorkspaceFields, workspaceObjectTable, type WorkspaceObject } from "./migrations/plan";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

/** Direct reads and lookups expose the same UTC timestamp regardless of the session time zone. */
export function workspaceJsonValue(type: string, cell: SQLWrapper) {
  return type === "datetime"
    ? sql`to_char(${cell} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
    : cell;
}

/** The caller selects the workspace schema in FROM and leaves the table unaliased. */
export function workspaceValues(
  organizationId: string,
  key: WorkspaceObject,
  fields: readonly ExtensionColumn[],
): SQL<RowValues> {
  const table = workspaceObjectTable(organizationId, key);
  const pairs = planWorkspaceFields(fields).map(({ field, name }) => {
    const cell = sql`${table}.${name}`;
    return sql`${field.id}::text, ${workspaceJsonValue(field.type, cell)}`;
  });
  return sql<RowValues>`jsonb_strip_nulls(jsonb_build_object(${sql.join(pairs, sql`, `)}))`;
}

/** Replace the supplied scalar cells. Skip the UPDATE for an empty assignment list. */
export function workspaceAssignments(fields: readonly ExtensionColumn[], values: RowValues): SQL {
  const assignments = planWorkspaceFields(fields).map(
    ({ field, name, value }) => sql`${name} = ${value(values[field.id] ?? null)}`,
  );
  return sql.join(assignments, sql`, `);
}

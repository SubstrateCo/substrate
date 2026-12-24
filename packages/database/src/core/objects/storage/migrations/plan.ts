import { columnTypes } from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../../errors";
import type { ExtensionColumn } from "../../extensions/types";
import { scalarColumn } from "../columns";
import { fieldColumnName, workspaceSchemaName } from "../names";
import { sql } from "drizzle-orm";

const tables = { task: "tasks", project: "projects" };
export type WorkspaceObject = keyof typeof tables;

type AddColumn = {
  kind: "addNullableColumn";
  field: Exclude<ExtensionColumn, { type: "actor" | "record" }>;
};

export function planWorkspaceFields(fields: readonly ExtensionColumn[]): AddColumn[] {
  const names = new Set<string>();
  const actions: AddColumn[] = [];
  for (const field of fields) {
    if (field.type === "record") continue;
    if (field.type === "actor" || !columnTypes.includes(field.type))
      throw new ValidationError("Unsupported workspace column type.");
    const name = fieldColumnName(field.id);
    if (names.has(name)) throw new ValidationError("Duplicate workspace column.");
    names.add(name);
    actions.push({ kind: "addNullableColumn", field });
  }
  return actions;
}

export function workspaceFieldStatement(
  organizationId: string,
  key: WorkspaceObject,
  fields: readonly ExtensionColumn[],
) {
  if (!Object.hasOwn(tables, key)) throw new ValidationError("Invalid workspace object.");
  const schema = sql.identifier(workspaceSchemaName({ organizationId }));
  const table = sql.identifier(tables[key]);
  const additions = planWorkspaceFields(fields).map(({ field }) => {
    const column = scalarColumn(field);
    return sql`ADD COLUMN ${column.name} ${column.type}`;
  });
  if (!additions.length) return;
  return sql`ALTER TABLE ${schema}.${table} ${sql.join(additions, sql`, `)}`;
}

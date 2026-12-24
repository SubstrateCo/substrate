import { columnTypes } from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../../errors";
import type { ExtensionColumn } from "../../extensions/types";
import { scalarColumn } from "../columns";
import { fieldColumnName, workspaceSchemaName } from "../names";
import { sql } from "drizzle-orm";

const tables = {
  task: "tasks",
  project: "projects",
  contact: "contacts",
  company: "companies",
  contact_interaction: "contact_interactions",
};
export type WorkspaceObject = keyof typeof tables;

export function isWorkspaceObject(key: string): key is WorkspaceObject {
  return Object.hasOwn(tables, key);
}

export function workspaceObjectTable(organizationId: string, key: WorkspaceObject) {
  if (!isWorkspaceObject(key)) throw new ValidationError("Invalid workspace object.");
  const schema = sql.identifier(workspaceSchemaName({ organizationId }));
  return sql`${schema}.${sql.identifier(tables[key])}`;
}

type AddColumn = {
  kind: "addNullableColumn";
  field: Exclude<ExtensionColumn, { type: "actor" | "record" | "lookup" }>;
};

export function planWorkspaceFields(fields: readonly ExtensionColumn[]): AddColumn[] {
  const names = new Set<string>();
  const actions: AddColumn[] = [];
  for (const field of fields) {
    if (field.type === "record" || field.type === "lookup") continue;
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
  const table = workspaceObjectTable(organizationId, key);
  const additions = planWorkspaceFields(fields).map(({ field }) => {
    const column = scalarColumn(field);
    return sql`ADD COLUMN ${column.name} ${column.type}`;
  });
  if (!additions.length) return;
  return sql`ALTER TABLE ${table} ${sql.join(additions, sql`, `)}`;
}

import type { EntityType } from "@substrate/contracts/records";
import { cellReferences, type RowCells, type TableColumn } from "@substrate/contracts/tables/input";

import { entities } from "../../core/entities/schema";
import type { ObjectDefinition, ObjectField } from "../../core/objects";
import { fieldActive } from "../../core/objects/availability";
import { extensionObjectKeys } from "../../core/objects/extensions/definition";
import { objectExtensionValues } from "../../core/objects/extensions/schema";
import { workspaceJsonValue } from "../../core/objects/storage/fields";
import {
  isWorkspaceObject,
  workspaceObjectTable,
} from "../../core/objects/storage/migrations/plan";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { authorizedObjectDefinition } from "../objects/definitions";
import { readExtensionSchema } from "../objects/extensions/catalog";
import { resolveDefinition } from "./query/query";
import { tableColumns, tableRows } from "./schema";
import { tableStorage } from "./storage/rows";
import { and, Column, eq, inArray, is, sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";

type ReferenceColumn = Extract<TableColumn, { type: "record" }>;
type Target = { type: "table"; tableId: string } | { type: "builtin"; key: EntityType };

function targets(column: ReferenceColumn): Target[] {
  if (column.targetTableId) return [{ type: "table", tableId: column.targetTableId }];
  return column.types.map((key) => ({ type: "builtin", key }));
}

function eligible(field: ObjectField | undefined): field is ObjectField {
  return (
    !!field &&
    field.operations.includes("read") &&
    !field.reference &&
    [
      "text",
      "string",
      "number",
      "checkbox",
      "boolean",
      "date",
      "datetime",
      "select",
      "multi_select",
      "url",
    ].includes(field.type)
  );
}

async function definition(
  ctx: RepositoryContext,
  target: Target,
  tableId: string,
  columns: TableColumn[],
): Promise<ObjectDefinition> {
  if (target.type === "table" && target.tableId === tableId)
    return resolveDefinition(columns, 1, ctx.scope, tableId);
  return (
    await authorizedObjectDefinition(
      ctx,
      target.type === "table"
        ? { kind: "table", tableId: target.tableId }
        : { kind: "builtin", key: target.key },
    )
  ).definition;
}

/** Definitions authorize the schema. Target records are independently filtered on each read. */
export async function validateLookups(
  ctx: RepositoryContext,
  tableId: string,
  columns: TableColumn[],
) {
  const definitions = new Map<string, ObjectDefinition>();
  for (const lookup of columns) {
    if (lookup.type !== "lookup" || lookup.retired) continue;
    const reference = columns.find((column) => column.id === lookup.referenceFieldId);
    if (!reference || reference.type !== "record" || reference.retired)
      throw new ValidationError("A lookup requires an active record field.");
    for (const target of targets(reference)) {
      const key = target.type === "table" ? target.tableId : target.key;
      let resolved = definitions.get(key);
      if (!resolved) {
        resolved = await definition(ctx, target, tableId, columns);
        definitions.set(key, resolved);
      }
      const field = Object.hasOwn(resolved.fields, lookup.targetFieldId)
        ? resolved.fields[lookup.targetFieldId]
        : undefined;
      if (!eligible(field))
        throw new ValidationError(
          "Choose a readable scalar target field. Lookup chains are not supported.",
        );
    }
  }
}

const lookupValue = z.union([
  z.string().transform((value) => ({ type: "text" as const, value })),
  z.number().transform((value) => ({ type: "number" as const, value })),
  z.boolean().transform((value) => ({ type: "boolean" as const, value })),
  z.array(z.string()).transform((value) => ({ type: "array" as const, value })),
  z.date().transform((value) => ({ type: "date" as const, value })),
  z.null().transform((value) => ({ type: "empty" as const, value })),
]);

function formatted(
  cell: z.output<typeof lookupValue>,
  field: ObjectField,
  column?: TableColumn,
): string {
  if (cell.type === "empty") return "";
  if (column?.type === "number" && cell.type === "number") {
    let style: Intl.NumberFormatOptions["style"] = "decimal";
    if (column.format === "currency") style = "currency";
    if (column.format === "percent") style = "percent";
    return new Intl.NumberFormat("en-US", {
      style,
      currency: column.currency,
      minimumFractionDigits: column.decimals,
      maximumFractionDigits: column.decimals,
    }).format(cell.value);
  }
  if (column?.type === "select")
    return column.options.find((option) => option.id === cell.value)?.name ?? "";
  if (column?.type === "multi_select" && cell.type === "array")
    return cell.value
      .map((id) => column.options.find((option) => option.id === id)?.name ?? "")
      .filter(Boolean)
      .join(", ");
  if (cell.type === "date") return cell.value.toISOString();
  if (cell.type === "boolean") return cell.value ? "Yes" : "No";
  if (field.title) return field.title(cell.value);
  if (cell.type === "array") return cell.value.join(", ");
  return String(cell.value);
}

/** No hidden target's value or placeholder contributes to the formatted cell. */
export async function hydrateLookups(
  ctx: RepositoryContext,
  tableId: string,
  columns: TableColumn[],
  rows: { entityId: string; values: RowCells }[],
) {
  if (!rows.length) return;
  const lookups = columns.filter(
    (column): column is Extract<TableColumn, { type: "lookup" }> =>
      column.type === "lookup" && !column.retired,
  );
  if (!lookups.length) return;
  // The repository hydrates dependencies, then removes fields outside the public projection.
  const linked = (row: { values: RowCells }, fieldId: string) =>
    cellReferences(row.values[fieldId]);
  const definitions = new Map<string, ObjectDefinition | null>();
  for (const lookup of lookups) {
    for (const row of rows) delete row.values[lookup.id];
    const reference = columns.find((column) => column.id === lookup.referenceFieldId);
    if (!reference || reference.type !== "record" || reference.retired) continue;
    const values = new Map<string, string>();
    for (const target of targets(reference)) {
      const ids = [
        ...new Set(
          rows.flatMap((row) =>
            linked(row, reference.id)
              .filter(
                (item) =>
                  item.title !== null &&
                  item.entityType === (target.type === "table" ? "table_row" : target.key),
              )
              .map((item) => item.entityId),
          ),
        ),
      ];
      if (!ids.length) continue;
      const key = target.type === "table" ? target.tableId : target.key;
      if (!definitions.has(key)) {
        try {
          definitions.set(key, await definition(ctx, target, tableId, columns));
        } catch (error) {
          if (!(error instanceof AccessDeniedError || error instanceof AppDisabledError))
            throw error;
          definitions.set(key, null);
        }
      }
      const resolved = definitions.get(key);
      const field =
        resolved && Object.hasOwn(resolved.fields, lookup.targetFieldId)
          ? resolved.fields[lookup.targetFieldId]
          : undefined;
      if (!eligible(field)) continue;
      let column: TableColumn | undefined;
      if (target.type === "table") {
        if (target.tableId === tableId)
          column = columns.find((item) => item.id === lookup.targetFieldId);
        else {
          const [stored] = await ctx.db
            .select({ definition: tableColumns.definition })
            .from(tableColumns)
            .where(
              and(
                eq(tableColumns.organizationId, ctx.scope.organizationId),
                eq(tableColumns.tableEntityId, target.tableId),
                eq(tableColumns.id, lookup.targetFieldId),
              ),
            );
          column = stored?.definition;
        }
      } else if (field.binding.partition === "extensions") {
        const key = extensionObjectKeys.find((key) => key === target.key);
        if (key) {
          const schema = await readExtensionSchema(ctx, key);
          column = schema.fields.find(
            ({ definition }) => definition.id === lookup.targetFieldId,
          )?.definition;
        }
      }
      let selected = field.binding.select;
      const header =
        field.binding.partition === "header" || (is(selected, Column) && selected.name === "title");
      if (header) selected = entities.title;
      if (target.type === "table" && column)
        selected = sql`to_jsonb(${workspaceJsonValue(column.type, tableStorage(ctx.scope.organizationId, target.tableId).cell(column))})`;
      const value = target.type === "builtin" ? workspaceJsonValue(field.type, selected) : selected;
      let source: SQLWrapper | undefined;
      if (target.type === "table") source = tableRows;
      else if (!header) {
        if (isWorkspaceObject(target.key))
          source = workspaceObjectTable(ctx.scope.organizationId, target.key);
        else if (field.binding.partition === "extensions") source = objectExtensionValues;
        else if (is(selected, Column)) source = selected.table;
        else continue;
      }
      const query = ctx.db
        .select({
          entityId: entities.entityId,
          value: sql<unknown>`${value}`,
        })
        .from(entities)
        .$dynamic();
      if (source)
        query.innerJoin(
          sql`${source}`,
          sql`${source}.organization_id = ${entities.organizationId}
        AND ${source}.entity_id = ${entities.entityId}`,
        );
      if (target.type === "table") {
        const storage = tableStorage(ctx.scope.organizationId, target.tableId);
        query.innerJoin(storage.table, storage.on(entities.entityId));
      }
      const found = await query.where(
        and(
          eq(entities.organizationId, ctx.scope.organizationId),
          inArray(entities.entityId, ids),
          ctx.readable(
            entities.entityId,
            "view",
            target.type === "table" ? "table_row" : undefined,
          ),
          target.type === "table"
            ? eq(tableRows.tableEntityId, target.tableId)
            : eq(entities.entityType, target.key),
          target.type === "builtin" && isWorkspaceObject(target.key)
            ? fieldActive(ctx.scope.organizationId, target.key, lookup.targetFieldId)
            : undefined,
          target.type === "builtin" && source === objectExtensionValues
            ? sql`${objectExtensionValues.objectKey} = ${target.key}`
            : undefined,
        ),
      );
      for (const item of found) {
        const parsed = lookupValue.safeParse(item.value);
        if (parsed.success) values.set(item.entityId, formatted(parsed.data, field, column));
      }
    }
    for (const row of rows) {
      const text = linked(row, reference.id)
        .map((item) => values.get(item.entityId))
        .filter((value) => value !== undefined && value !== "");
      if (text.length) row.values[lookup.id] = text.join(", ");
    }
  }
}

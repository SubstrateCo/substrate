import type {
  CellValue,
  QueryRows,
  RowValues,
  TableColumn,
  TableFilter,
} from "@substrate/contracts/tables/input";

import { activeActorCondition, visibleActorCondition } from "../../../core/actors/access";
import { actorDisplayName } from "../../../core/actors/display-name";
import { actors } from "../../../core/actors/schema";
import { entities } from "../../../core/entities/schema";
import { entityAppsEnabled } from "../../../core/permissions/app-visibility";
import type { ActorScope } from "../../../core/repository-context";
import { requestFingerprint } from "../../../core/requests/once";
import { ValidationError } from "../../../errors";
import { tableRowActors, tableRowReferences, tableRows } from "../schema";
import { and, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

function textArray(values: string[]) {
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;
}

function projectedValues(columns: TableColumn[], columnIds: string[] | undefined) {
  if (columnIds === undefined) return tableRows.values;
  const selected = new Set(columnIds);
  // IDs have been validated against this schema. Hydration still filters requested keys,
  // including any stored keys outside the schema, without aggregating every full-width row.
  if (columns.every((column) => selected.has(column.id))) return tableRows.values;
  if (!columnIds.length) return sql<RowValues>`'{}'::jsonb`;
  // Iterate requested keys, not every stored cell. The scalar aggregate keeps one row
  // per result and the existence check keeps missing cells absent (not JSON null).
  return sql<RowValues>`coalesce((SELECT jsonb_object_agg(cell.id, ${tableRows.values} -> cell.id)
    FROM unnest(${textArray(columnIds)}) AS cell(id)
    WHERE ${tableRows.values} ? cell.id), '{}'::jsonb)`;
}

function columnExpression(column: TableColumn) {
  const value = sql`(${tableRows.values} ->> ${column.id})`;
  switch (column.type) {
    case "number":
      return sql`(${value})::numeric`;
    case "checkbox":
      return sql`(${value})::boolean`;
    case "date":
      return sql`(${value})::date`;
    case "datetime":
      return sql`(${value})::timestamptz`;
    case "actor":
      return sql`(SELECT min(ta.actor_entity_id::text) FROM ${tableRowActors} ta
      WHERE ta.organization_id = ${tableRows.organizationId} AND ta.table_entity_id = ${tableRows.tableEntityId}
        AND ta.row_entity_id = ${tableRows.entityId} AND ta.column_id = ${column.id})`;
    case "multi_select":
      return sql`(${tableRows.values} -> ${column.id})::text COLLATE "C"`;
    case "record":
      throw new ValidationError(
        "Record columns cannot be sorted or compared. Filter them with any_of, none_of, is_empty or is_not_empty.",
      );
    case "text":
    case "url":
    case "select":
      return sql`${value} COLLATE "C"`;
  }
}

function sortExpression(column: TableColumn, scope: ActorScope) {
  if (column.type === "select") {
    if (!column.options.length) return sql`NULL::text`;
    return sql`(CASE ${columnExpression(column)}
      ${sql.join(
        column.options.map((option) => sql`WHEN ${option.id} THEN ${option.name}`),
        sql` `,
      )}
      END) COLLATE "C"`;
  }
  if (column.type === "actor") {
    const name = actorDisplayName();
    return sql`(SELECT min(${name} COLLATE "C")
      FROM ${tableRowActors} INNER JOIN ${actors}
        ON ${actors.organizationId} = ${tableRowActors.organizationId} AND ${actors.entityId} = ${tableRowActors.actorEntityId}
      WHERE ${tableRowActors.organizationId} = ${tableRows.organizationId}
        AND ${tableRowActors.rowEntityId} = ${tableRows.entityId} AND ${tableRowActors.columnId} = ${column.id}
        AND ${activeActorCondition()} AND ${visibleActorCondition(scope)}) COLLATE "C"`;
  }
  if (column.type === "text" || column.type === "url")
    return sql`nullif(${columnExpression(column)}, '')`;
  if (column.type === "multi_select") return sql`nullif(${columnExpression(column)}, '[]')`;
  return columnExpression(column);
}

function comparisonValue(column: TableColumn, value: CellValue | undefined) {
  if (column.type === "number") {
    const parsed = z.number().safeParse(value);
    if (!parsed.success) throw new ValidationError("Use a finite number for this filter.");
    return sql`${parsed.data}::numeric`;
  }
  if (column.type === "checkbox") {
    const parsed = z.boolean().safeParse(value);
    if (!parsed.success) throw new ValidationError("Use true or false for this filter.");
    return sql`${parsed.data}::boolean`;
  }
  const text = z.string().safeParse(value);
  if (!text.success) throw new ValidationError("Use a string for this filter.");
  value = text.data;
  if (column.type === "date") {
    const parsed = z.iso.date().safeParse(value);
    if (!parsed.success) throw new ValidationError("Use a valid YYYY-MM-DD date.");
    return sql`${value}::date`;
  }
  if (column.type === "datetime") {
    if (!z.iso.datetime({ offset: true }).safeParse(value).success)
      throw new ValidationError("Use an ISO date-time with a time-zone offset.");
    return sql`${value}::timestamptz`;
  }
  return sql`${value}::text COLLATE "C"`;
}

function arrayValue(filter: TableFilter) {
  if (!Array.isArray(filter.value) || !filter.value.length)
    throw new ValidationError("Use a non-empty list of IDs for this filter.");
  return filter.value;
}

/**
 * Whether the row's record cell references a live record of an enabled app, or one of `ids`. A filter by ID tells
 * the reader nothing new: rows show the IDs of referenced records, even ones they cannot open.
 */
function referencesRecord(column: TableColumn, ids?: string[]) {
  return sql`EXISTS (SELECT 1 FROM ${tableRowReferences}
    JOIN ${entities} ON ${entities.organizationId} = ${tableRowReferences.organizationId}
      AND ${entities.entityId} = ${tableRowReferences.referencedEntityId} AND ${entities.deletedAt} IS NULL
      AND ${entityAppsEnabled(tableRows.organizationId, entities.entityType)}
    JOIN ${entities} ref_container ON ref_container.organization_id = ${entities.organizationId}
      AND ref_container.entity_id = ${entities.accessEntityId}
      AND ref_container.deleted_at IS NULL
    WHERE ${tableRowReferences.organizationId} = ${tableRows.organizationId}
      AND ${tableRowReferences.tableEntityId} = ${tableRows.tableEntityId}
      AND ${tableRowReferences.rowEntityId} = ${tableRows.entityId}
      AND ${tableRowReferences.columnId} = ${column.id}
      ${ids ? sql`AND ${tableRowReferences.referencedEntityId} = ANY(${textArray(ids)}::uuid[])` : sql``})`;
}

function compileFilter(column: TableColumn, filter: TableFilter): SQL {
  if (column.type === "record") {
    switch (filter.operator) {
      case "is_empty":
        return sql`NOT ${referencesRecord(column)}`;
      case "is_not_empty":
        return referencesRecord(column);
      case "any_of":
        return referencesRecord(column, arrayValue(filter));
      case "none_of":
        return sql`NOT ${referencesRecord(column, arrayValue(filter))}`;
      case "eq":
      case "neq":
      case "contains":
      case "gt":
      case "gte":
      case "lt":
      case "lte":
        throw new ValidationError(
          "Filter a record column with any_of or none_of and record IDs, or with is_empty or is_not_empty.",
        );
    }
  }
  const expression = columnExpression(column);
  const raw = sql`(${tableRows.values} -> ${column.id})`;
  if (filter.operator === "is_empty" || filter.operator === "is_not_empty") {
    const empty =
      column.type === "actor"
        ? sql`${expression} IS NULL`
        : sql`(${expression} IS NULL OR ${raw} IN ('""'::jsonb, '[]'::jsonb))`;
    return filter.operator === "is_empty" ? empty : sql`NOT (${empty})`;
  }
  if (column.type === "select" || column.type === "multi_select") {
    const values = Array.isArray(filter.value) ? filter.value : [filter.value];
    if (values.some((id) => !column.options.some((option) => option.id === id)))
      throw new ValidationError("Choose filter options from this column.");
  }
  if (column.type === "actor" || column.type === "multi_select") {
    if (filter.operator !== "any_of" && filter.operator !== "none_of")
      throw new ValidationError(
        "Use any_of, none_of, or an empty-value operator for a multiple-value field.",
      );
    const values = arrayValue(filter);
    const match =
      column.type === "actor"
        ? sql`EXISTS (SELECT 1 FROM ${tableRowActors}
      WHERE ${tableRowActors.organizationId} = ${tableRows.organizationId}
        AND ${tableRowActors.tableEntityId} = ${tableRows.tableEntityId}
        AND ${tableRowActors.rowEntityId} = ${tableRows.entityId}
        AND ${tableRowActors.columnId} = ${column.id}
        AND ${tableRowActors.actorEntityId} = ANY(${textArray(values)}::uuid[]))`
        : sql`coalesce(${raw} ?| ${textArray(values)}, false)`;
    return filter.operator === "any_of" ? match : sql`NOT (${match})`;
  }
  if (filter.operator === "any_of" || filter.operator === "none_of") {
    if (column.type !== "select")
      throw new ValidationError("Use any_of only for options or assignees.");
    const match = sql`coalesce(${expression} = ANY(${textArray(arrayValue(filter))}), false)`;
    return filter.operator === "any_of" ? match : sql`NOT (${match})`;
  }
  const value = comparisonValue(column, filter.value);
  switch (filter.operator) {
    case "eq":
      return sql`${expression} IS NOT DISTINCT FROM ${value}`;
    case "neq":
      return sql`${expression} IS DISTINCT FROM ${value}`;
    case "contains":
      if (column.type !== "text" && column.type !== "url")
        throw new ValidationError("Contains applies only to text and URL columns.");
      return sql`strpos(lower(${expression}), lower(${value})) > 0`;
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      if (!["number", "date", "datetime"].includes(column.type))
        throw new ValidationError("Range filters require a number or date column.");
      switch (filter.operator) {
        case "gt":
          return sql`${expression} > ${value}`;
        case "gte":
          return sql`${expression} >= ${value}`;
        case "lt":
          return sql`${expression} < ${value}`;
        case "lte":
          return sql`${expression} <= ${value}`;
      }
  }
}

const cursorSchema = z.strictObject({
  fingerprint: z.string(),
  rowId: z.uuid(),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
});
export function compileQuery(
  columns: TableColumn[],
  schemaVersion: number,
  scope: ActorScope,
  input: QueryRows,
) {
  const { organizationId, actorEntityId } = scope;
  const byId = new Map(columns.map((column) => [column.id, column]));
  function requireColumn(id: string) {
    const column = byId.get(id);
    if (!column) throw new ValidationError(`Column ${id} is not in this table. Reload its schema.`);
    return column;
  }
  if (new Set(input.filters.map((filter) => filter.fieldId)).size !== input.filters.length)
    throw new ValidationError("Use one filter per column.");
  for (const id of input.columnIds ?? []) requireColumn(id);
  const predicates = input.filters.map((filter) =>
    compileFilter(requireColumn(filter.fieldId), filter),
  );
  const sortColumn = input.sort ? requireColumn(input.sort.fieldId) : null;
  const expression = sortColumn ? sortExpression(sortColumn, scope) : null;
  const descending = input.sort?.direction === "desc";
  const fingerprint = requestFingerprint({
    organizationId,
    actorEntityId,
    tableId: input.tableId,
    filters: input.filters,
    sort: input.sort,
    columnIds: input.columnIds,
    schemaVersion,
  });
  if (input.cursor) {
    let cursor: z.output<typeof cursorSchema>;
    try {
      cursor = cursorSchema.parse(JSON.parse(Buffer.from(input.cursor, "base64url").toString()));
    } catch {
      throw new ValidationError("Invalid cursor. Restart pagination.");
    }
    if (cursor.fingerprint !== fingerprint)
      throw new ValidationError("The query or schema changed. Restart pagination.");
    if (!expression) {
      // Unsorted pagination orders directly by the indexed (organization_id, table_entity_id, entity_id) key.
      predicates.push(gt(tableRows.entityId, cursor.rowId));
    } else if (cursor.value === null)
      predicates.push(and(isNull(expression), gt(tableRows.entityId, cursor.rowId))!);
    else {
      let typedValue = cursor.value;
      if (sortColumn?.type === "number") typedValue = z.coerce.number().parse(cursor.value);
      if (sortColumn?.type === "checkbox")
        typedValue = z.enum(["true", "false"]).parse(cursor.value) === "true";
      const value =
        sortColumn && sortColumn.type !== "actor" && sortColumn.type !== "multi_select"
          ? comparisonValue(sortColumn, typedValue)
          : sql`${String(cursor.value)}::text COLLATE "C"`;
      predicates.push(
        or(
          sql`${expression} IS NULL`,
          descending ? sql`${expression} < ${value}` : sql`${expression} > ${value}`,
          and(sql`${expression} = ${value}`, gt(tableRows.entityId, cursor.rowId)),
        )!,
      );
    }
  }
  let sortValue = sql<string | null>`${tableRows.entityId}::text`.as("sort_value");
  if (expression) {
    sortValue =
      sortColumn?.type === "datetime"
        ? sql<
            string | null
          >`to_char((${expression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
            "sort_value",
          )
        : sql<string | null>`(${expression})::text`.as("sort_value");
  }
  return {
    values: projectedValues(columns, input.columnIds),
    where: and(...predicates),
    order: expression
      ? [
          descending ? sql`${expression} DESC NULLS LAST` : sql`${expression} ASC NULLS LAST`,
          tableRows.entityId,
        ]
      : [tableRows.entityId],
    sortValue,
    cursor: (rowId: string, value: string | null) =>
      Buffer.from(JSON.stringify({ fingerprint, rowId, value })).toString("base64url"),
  };
}

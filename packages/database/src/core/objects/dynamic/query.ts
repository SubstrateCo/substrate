import {
  rowValues,
  type CellValue,
  type QueryRows,
  type RowValues,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { ValidationError } from "../../../errors";
import type { ActorScope } from "../../repository-context";
import { requestFingerprint } from "../../requests/once";
import {
  compileObjectPredicate,
  objectField,
  type FieldBinding,
  type ObjectPredicate,
} from "../index";
import { resolveDynamicDefinition, type DynamicReferenceDefinition } from "./definition";
import { and, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

/** Trusted storage expressions and relation operations supplied by the owning repository. */
export interface DynamicQueryStorage {
  readonly values: SQL<RowValues>;
  readonly entityId: SQL<string>;
  readonly actorValue: (column: TableColumn) => SQL;
  readonly actorSort: (column: TableColumn) => SQL;
  readonly actorMatch: (column: TableColumn, ids: string[]) => SQL;
  readonly referencesRecord: (column: TableColumn, ids?: string[]) => SQL;
}

export function textArray(values: string[]) {
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;
}

function projectedValues(
  columns: TableColumn[],
  columnIds: string[] | undefined,
  storage: DynamicQueryStorage,
) {
  if (columnIds === undefined) return storage.values;
  const selected = new Set(columnIds);
  // IDs have been validated against this schema. Hydration still filters requested keys,
  // including any stored keys outside the schema, without aggregating every full-width row.
  if (columns.every((column) => selected.has(column.id))) return storage.values;
  if (!columnIds.length) return sql<RowValues>`'{}'::jsonb`;
  // Iterate requested keys, not every stored cell. The scalar aggregate keeps one row
  // per result and the existence check keeps missing cells absent (not JSON null).
  return sql<RowValues>`coalesce((SELECT jsonb_object_agg(cell.id, ${storage.values} -> cell.id)
    FROM unnest(${textArray(columnIds)}) AS cell(id)
    WHERE ${storage.values} ? cell.id), '{}'::jsonb)`;
}

function columnExpression(column: TableColumn, storage: DynamicQueryStorage) {
  const value = sql`(${storage.values} ->> ${column.id})`;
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
      return storage.actorValue(column);
    case "multi_select":
      return sql`(${storage.values} -> ${column.id})::text COLLATE "C"`;
    case "record":
      throw new ValidationError(
        "Record columns cannot be sorted or compared. Filter them with any_of, none_of, is_empty or is_not_empty.",
      );
    case "lookup":
      return sql`NULL::text`;
    case "text":
    case "url":
    case "select":
      return sql`${value} COLLATE "C"`;
  }
}

function sortExpression(column: TableColumn, storage: DynamicQueryStorage) {
  if (column.type === "select") {
    if (!column.options.length) return sql`NULL::text`;
    return sql`(CASE ${columnExpression(column, storage)}
      ${sql.join(
        column.options.map((option) => sql`WHEN ${option.id} THEN ${option.name}`),
        sql` `,
      )}
      END) COLLATE "C"`;
  }
  if (column.type === "actor") return storage.actorSort(column);
  if (column.type === "text" || column.type === "url")
    return sql`nullif(${columnExpression(column, storage)}, '')`;
  if (column.type === "multi_select")
    return sql`nullif(${columnExpression(column, storage)}, '[]')`;
  return columnExpression(column, storage);
}

// eslint-disable-next-line deslop/no-unknown-parameters -- The generic field binding accepts unknown operands; each branch validates its scalar type.
function comparisonValue(column: TableColumn, value: unknown) {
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

function arrayValue(filter: ObjectPredicate) {
  const parsed = z.array(z.string()).min(1).safeParse(filter.value);
  if (!parsed.success) throw new ValidationError("Use a non-empty list of IDs for this filter.");
  return parsed.data;
}

function compileFilter(
  column: TableColumn,
  filter: ObjectPredicate,
  storage: DynamicQueryStorage,
): SQL {
  if (column.type === "record") {
    switch (filter.operator) {
      case "is_empty":
        return sql`NOT ${storage.referencesRecord(column)}`;
      case "is_not_empty":
        return storage.referencesRecord(column);
      case "any_of":
        return storage.referencesRecord(column, arrayValue(filter));
      case "none_of":
        return sql`NOT ${storage.referencesRecord(column, arrayValue(filter))}`;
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
  const expression = columnExpression(column, storage);
  const raw = sql`(${storage.values} -> ${column.id})`;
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
        ? storage.actorMatch(column, values)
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
    case "neq":
      break;
    case "contains":
      if (column.type !== "text" && column.type !== "url")
        throw new ValidationError("Contains applies only to text and URL columns.");
      break;
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      if (!["number", "date", "datetime"].includes(column.type))
        throw new ValidationError("Range filters require a number or date column.");
      break;
  }
  switch (filter.operator) {
    case "eq":
      return sql`${expression} IS NOT DISTINCT FROM ${value}`;
    case "neq":
      return sql`${expression} IS DISTINCT FROM ${value}`;
    case "contains":
      return sql`strpos(lower(${expression}), lower(${value})) > 0`;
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

export function dynamicFieldBinding(
  column: TableColumn,
  storage: DynamicQueryStorage,
): FieldBinding<CellValue> {
  return {
    key: column.type === "actor" || column.type === "record" ? column.type : "values",
    partition: column.type === "actor" || column.type === "record" ? column.type : "values",
    select: column.type === "record" ? sql`NULL` : columnExpression(column, storage),
    // The parser preserves this supplied field ID and rejects missing or malformed cells.
    read: (record) => rowValues.parse({ [column.id]: record[column.id] })[column.id]!,
    predicate: (operator, value) =>
      compileFilter(column, { fieldId: column.id, operator, value }, storage),
    sort:
      column.type === "record" || column.type === "lookup"
        ? undefined
        : sortExpression(column, storage),
  };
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
  storage: DynamicQueryStorage,
  references?: ReadonlyMap<string, DynamicReferenceDefinition>,
) {
  const { organizationId, actorEntityId } = scope;
  const definition = resolveDynamicDefinition({
    organizationId,
    tableId: input.tableId,
    revision: schemaVersion,
    columns,
    binding: (column) => dynamicFieldBinding(column, storage),
    references,
  });
  const byId = new Map(
    columns.flatMap((column) => (column.retired ? [] : [[column.id, column] as const])),
  );
  function requireColumn(id: string) {
    const column = byId.get(id);
    if (!column) throw new ValidationError(`Column ${id} is not in this table. Reload its schema.`);
    return column;
  }
  if (new Set(input.filters.map((filter) => filter.fieldId)).size !== input.filters.length)
    throw new ValidationError("Use one filter per column.");
  for (const id of input.columnIds ?? []) requireColumn(id);
  for (const id of input.columnIds ?? []) objectField(definition, id, "read");
  const predicates = input.filters.map((filter) => {
    requireColumn(filter.fieldId);
    return compileObjectPredicate(definition, filter);
  });
  const sortColumn = input.sort ? requireColumn(input.sort.fieldId) : null;
  // Keep the existing record-sort error before checking the generic operation allowlist.
  if (sortColumn?.type === "record") sortExpression(sortColumn, storage);
  const expression = sortColumn
    ? objectField(definition, sortColumn.id, "sort").binding.sort!
    : null;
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
      predicates.push(gt(storage.entityId, cursor.rowId));
    } else if (cursor.value === null)
      predicates.push(and(isNull(expression), gt(storage.entityId, cursor.rowId))!);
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
          and(sql`${expression} = ${value}`, gt(storage.entityId, cursor.rowId)),
        )!,
      );
    }
  }
  let sortValue = sql<string | null>`${storage.entityId}::text`.as("sort_value");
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
    values: projectedValues(columns, input.columnIds, storage),
    where: and(...predicates),
    order: expression
      ? [
          descending ? sql`${expression} DESC NULLS LAST` : sql`${expression} ASC NULLS LAST`,
          storage.entityId,
        ]
      : [storage.entityId],
    sortValue,
    cursor: (rowId: string, value: string | null) =>
      Buffer.from(JSON.stringify({ fingerprint, rowId, value })).toString("base64url"),
  };
}

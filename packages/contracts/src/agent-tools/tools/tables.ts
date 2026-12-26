import {
  columnsSchema,
  createTable,
  mutateRows,
  queryRows,
  rowCells,
  rowMutation,
  updateTable,
  viewDefinition,
} from "../../tables/input.ts";
import { recordLinks } from "./links.ts";
import { recordBatch } from "./record-batch.ts";
import { actorType, byAction, id, level, page, queryInput, type ToolDefinition } from "./shared.ts";
import { z } from "zod";

const row = z.object({
  entityId: id,
  tableEntityId: id,
  title: z.string().describe("The row's primary cell, or a stand-in when it is empty."),
  version: z.number().int(),
  values: rowCells,
});
const table = z.object({
  entityId: id,
  name: z.string(),
  archived: z.boolean(),
  schemaVersion: z.number().int(),
  rowCount: z.number().int(),
  columns: columnsSchema,
  primaryColumnId: id.nullable().describe("The column whose cell titles each row."),
  views: z.array(viewDefinition),
  level,
  members: z.array(z.object({ actorEntityId: id, level })),
});
export const tableRecordDetail = z.object({
  table,
  actors: z.array(z.object({ entityId: id, name: z.string(), type: actorType })),
});
export const tableRowDetail = row.extend({ linked: recordLinks });
const result = z.object({
  tableId: id,
  schemaVersion: z.number().int(),
  rows: z.array(row),
  deletedRowIds: z.array(id),
});
const mutation = byAction(rowMutation.options);
const edits = mutateRows.extend({
  mutations: recordBatch(z.discriminatedUnion("action", [mutation.create, mutation.update])),
});
const deletes = mutateRows.extend({ mutations: recordBatch(mutation.delete, "rowId") });

export const tableTools = {
  list_custom_tables: {
    title: "List custom tables",
    description:
      "Find readable custom tables, including archived ones. Returns IDs, archived status, row counts, schema versions and saved view IDs and names. Set query to part of the name. Use archive_records to archive or restore, share_record for access and list_activity for history. When at most 5 tables match, each carries its columns with their IDs, formats and options, so you can query and write rows without another read. get_record adds full saved view definitions, members and available actors in detail.",
    readOnly: true,
    input: z.strictObject({
      query: queryInput.query
        .unwrap()
        .min(1)
        .optional()
        .describe("Return only tables whose name contains this text, ignoring case."),
    }),
    output: page(
      table
        .pick({ entityId: true, name: true, archived: true, schemaVersion: true, rowCount: true })
        .extend({
          views: z.array(viewDefinition.pick({ id: true, name: true })),
          columns: columnsSchema
            .optional()
            .describe("Present when at most 5 tables match. Narrow with query to get them."),
        }),
    ),
  },
  query_custom_rows: {
    title: "Query custom table rows",
    description:
      "Filter, sort and page a table on the server. Filters are ANDed, one per column. Select/actor IDs come from get_record detail for the table. Use any_of/none_of for actor and multi-select fields. Actor and single-select fields sort by visible names. Empty values sort last. Keep query inputs unchanged when using nextCursor. Numbers are raw values; 0.25 means 25 percent. Record cells read as [{ entityType, entityId, title }], with a null title for a record you cannot open; filter them with any_of/none_of and record IDs, or is_empty. Record columns do not sort. Lookup cells are rendered strings and read-only.",
    readOnly: true,
    input: queryRows,
    output: page(row).extend({
      schemaVersion: z.number().int(),
    }),
  },
  create_custom_table: {
    creates: { field: "entityId", type: "table" },
    title: "Create custom table",
    description:
      "Create a typed table. Keep column and option UUIDs for row writes (schema version 1). primaryColumnId titles rows (text, number, url, select or date; default first text). Record columns require types; table_row columns require targetTableId for one exact table. Currency needs a code; percentages are fractions. Lookup columns take referenceFieldId and targetFieldId; their rendered strings are read-only.",
    readOnly: false,
    idempotent: true,
    input: createTable,
    output: table,
  },
  configure_custom_table: {
    targets: [{ field: "tableId", access: "owner", type: "table" }],
    title: "Configure custom table",
    description:
      "Patch table name or replace supplied columns/views using expectedSchemaVersion. Needs table ownership. Omitted fields stay unchanged. Preserve existing column and option IDs. Existing columns cannot be removed or change type; options cannot be removed. Set retired true to retire a column instead of removing it; retiring a live column waits for server-managed owner approval. Other valid changes run directly. primaryColumnId changes the column that titles rows; null removes row titles. A stale schema fails without changes.",
    readOnly: false,
    idempotent: true,
    input: updateTable,
    output: table,
  },
  mutate_custom_rows: {
    targets: [
      { field: "tableId", access: "edit", type: "table" },
      { field: "mutations[].sourceMessageId", access: "message" },
    ],
    shows: [{ field: "rows[].entityId", type: "table_row" }],
    title: "Create or patch custom table rows",
    description:
      "Atomically create or patch up to 100 rows, using column IDs as keys. Updates change set cells only; clear removes cells. Actor cells take arrays of IDs from detail.actors; record cells take arrays of readable record IDs matching the column's types. A table_row column requires targetTableId, and every referenced row must belong to that exact table. Lookup and retired columns cannot be written. Supply expectedSchemaVersion and each update's expectedVersion. Conflicts change nothing; reread before retrying.",
    readOnly: false,
    idempotent: true,
    input: edits,
    output: result,
  },
  delete_custom_rows: {
    targets: [
      { field: "tableId", access: "edit", type: "table" },
      { field: "mutations[].rowId", access: "view", type: "table_row" },
    ],
    title: "Delete custom table rows",
    description:
      "Delete explicit row IDs with expected row and schema versions, atomically. The server requests owner approval. Never select rows for deletion by an ambiguous display name.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    approval: "owner",
    input: deletes,
    output: result,
  },
} as const satisfies Record<string, ToolDefinition>;

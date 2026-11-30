import { permissionLevels } from "../../access/levels.ts";
import {
  columnsSchema,
  createTable,
  mutateRows,
  queryRows,
  rowCells,
  rowMutation,
  shareTable,
  updateTable,
  viewDefinition,
} from "../../tables/input.ts";
import { recordLinks } from "./links.ts";
import { id, type ToolDefinition } from "./shared.ts";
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
  schemaVersion: z.number().int(),
  rowCount: z.number().int(),
  columns: columnsSchema,
  primaryColumnId: id.nullable().describe("The column whose cell titles each row."),
  views: z.array(viewDefinition),
  level: z.enum(permissionLevels),
  members: z.array(z.object({ actorEntityId: id, level: z.enum(permissionLevels) })),
});
export const tableRecordDetail = z.object({
  table,
  actors: z.array(z.object({ entityId: id, name: z.string(), type: z.enum(["human", "agent"]) })),
});
export const tableRowDetail = row.extend({ linked: recordLinks });
const result = z.object({
  tableId: id,
  schemaVersion: z.number().int(),
  rows: z.array(row),
  deletedRowIds: z.array(id),
});
const edits = mutateRows.extend({
  mutations: z
    .array(z.discriminatedUnion("action", [rowMutation.options[0], rowMutation.options[1]]))
    .min(1)
    .max(100),
});
const deletes = mutateRows.extend({ mutations: z.array(rowMutation.options[2]).min(1).max(100) });

export const tableTools = {
  list_tables: {
    title: "List tables",
    description:
      "Find readable tables. Returns IDs, row counts and schema versions. Set query to part of the name. When at most 5 tables match, each carries its columns with their IDs, formats and options, so you can query and write rows without another read. get_record adds the saved views, members and available actors in detail.",
    readOnly: true,
    input: z.strictObject({
      query: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .optional()
        .describe("Return only tables whose name contains this text, ignoring case."),
    }),
    output: z.object({
      tables: z.array(
        table.pick({ entityId: true, name: true, schemaVersion: true, rowCount: true }).extend({
          columns: columnsSchema
            .optional()
            .describe("Present when at most 5 tables match. Narrow with query to get them."),
        }),
      ),
    }),
  },
  query_table_rows: {
    title: "Query table rows",
    description:
      "Filter, sort and page a table on the server. Filters are ANDed, one per column. Select/actor IDs come from get_record detail for the table. Use any_of/none_of for actor and multi-select fields. Actor and single-select fields sort by visible names. Empty values sort last. Keep query inputs unchanged when using nextCursor. Numbers are raw values; 0.25 means 25 percent. Record cells read as [{ entityType, entityId, title }], with a null title for a record you cannot open; filter them with any_of/none_of and record IDs, or is_empty. Record columns do not sort.",
    readOnly: true,
    input: queryRows,
    output: z.object({
      rows: z.array(row),
      nextCursor: z.string().nullable(),
      schemaVersion: z.number().int(),
    }),
  },
  create_table: {
    creates: { field: "entityId", type: "table" },
    title: "Create table",
    description:
      "Create a typed table. All columns are optional. Supply UUID column IDs and option IDs. primaryColumnId names the text, number, url, select or date column that titles rows; it defaults to the first text column. A record column lists the record types it accepts in types. Currency needs an explicit supported currency code; percentage stores fractions. Reuse requestId only for the same request.",
    readOnly: false,
    idempotent: true,
    input: createTable,
    output: table,
  },
  update_table: {
    targets: [{ field: "tableId", access: "edit", type: "table" }],
    title: "Update table schema",
    description:
      "Patch table name or replace supplied columns/views using expectedSchemaVersion. Omitted fields stay unchanged. Preserve existing column and option IDs. Existing columns cannot be removed or change type; options cannot be removed. primaryColumnId changes the column that titles rows; null removes row titles. A stale schema fails without changes.",
    readOnly: false,
    idempotent: true,
    input: updateTable,
    output: table,
  },
  mutate_table_rows: {
    targets: [
      { field: "tableId", access: "edit", type: "table" },
      // A mutation can delete its row.
      { field: "mutations[].sourceMessageId", access: "message" },
    ],
    shows: [{ field: "rows[].entityId", type: "table_row" }],
    title: "Create or patch table rows",
    description:
      "Atomically create or patch up to 100 rows. Use column IDs as cell keys. Updates change set cells only; clear explicitly removes cells. Actor cells are arrays of available actor IDs, even for single assignees. Record cells are arrays of IDs of records you can open, of the column's types, even for one record. Supply expectedSchemaVersion and expectedVersion for each update. Conflicts change nothing: read the current state and reconsider before a new request. Never blindly retry a stale edit.",
    readOnly: false,
    idempotent: true,
    input: edits,
    output: result,
  },
  delete_table_rows: {
    targets: [
      { field: "tableId", access: "edit", type: "table" },
      { field: "mutations[].rowId", access: "view", type: "table_row" },
    ],
    title: "Delete table rows",
    description:
      "Delete explicit row IDs with expected row and schema versions, atomically. The server requests owner approval. Never select rows for deletion by an ambiguous display name.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    approval: "owner",
    input: deletes,
    output: result,
  },
  share_table: {
    targets: [{ field: "tableId", access: "owner", type: "table" }],
    title: "Change table access",
    description:
      "Grant or revoke a person's access to the table and all its rows. Use a person's actor ID from get_record detail.actors or list_assignees, not an agent: agents use their owner's access. Null level revokes a direct grant. Only table owners can change access; the server requests owner approval.",
    readOnly: false,
    idempotent: true,
    approval: "owner",
    input: shareTable,
    output: z.object({ tableId: id }),
  },
  list_table_activity: {
    title: "Read table changes",
    description:
      "Read an access-checked page of table changes, including the responsible actor ID, affected row, and before/after values. Use the last activity ID as after for the next page.",
    readOnly: true,
    input: z.strictObject({ tableId: id, after: id.optional() }),
    output: z.object({
      items: z.array(
        z.object({
          id,
          rowEntityId: id.nullable(),
          actorEntityId: id,
          action: z.string(),
          changes: z.object({ before: z.json(), after: z.json() }),
          createdAt: z.string(),
        }),
      ),
    }),
  },
} as const satisfies Record<string, ToolDefinition>;

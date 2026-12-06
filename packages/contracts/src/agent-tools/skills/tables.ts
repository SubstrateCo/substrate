import type { AppGuide } from "./guide.ts";

export const tablesGuide: AppGuide = {
  app: "tables",
  title: "Tables",
  purpose:
    'Tables that your owner defines: trackers and spreadsheets with typed columns, saved views and human assignments. "Make a table", "start a tracker" and "a spreadsheet of" are about tables. One thing to do or remember is not: a to-do list is not a table.',
  rules: [
    'Create a table only when your owner asks for a table, tracker or spreadsheet to be made, or gives you many rows of structured data to keep. "Give me a list" or "show it as a table" asks for the format of your reply: answer there and create nothing.',
    "A row's title is its primary column cell and may be blank. Never identify a row for mutation by its title alone; use its ID.",
    "Read column definitions before writing cells. A percentage is a fraction (0.25 means 25%). Currency is a number format with an explicit currency code.",
    "Patch only the cells the owner asked to change. An omitted cell stays unchanged; clear explicitly removes it. Assignments neither share records nor notify actors.",
    "Stale row or schema versions reject the whole batch. Read current values, compare the owner's intent, and do not blindly retry an overwrite.",
    "A record column holds references to other workspace records. Write IDs of records you can open, found with search; a reference neither shares the record nor notifies anyone.",
    "Only humans can be assigned. If several people match the requested name, do not guess an assignee. Use an unambiguous identity from context or ask the owner which one they mean.",
  ],
  inputs: [
    "list_tables takes { query? }; returns tables with entityId and schemaVersion, and their columns when at most 5 match.",
    "get_record takes { recordId }; for a table, detail returns table columns, formats, primaryColumnId, schemaVersion, views and available actors.",
    "query_table_rows takes { tableId, filters?, sort?, columnIds?, cursor?, limit? }; returns rows with entityId and version. Filters are ANDed; one per field. Actor and multi-select filters use any_of/none_of.",
    "mutate_table_rows takes { requestId, tableId, expectedSchemaVersion, mutations: [{ action: 'create', values: { [columnId]: value } } | { action: 'update', rowId, expectedVersion, set?, clear? }] }. Actor and record values are arrays of IDs.",
  ],
  skill: {
    id: "substrate-tables",
    name: "substrate-tables",
    description:
      "Use for user-defined trackers and tables: typed cells, number formats, saved views, assignments, filtering, pagination and safe versioned edits.",
    content: `# Tables

Find a table with list_tables and part of its name. The result carries the columns, so go straight to query_table_rows or mutate_table_rows. Call get_record only for saved views, members or the people you can assign; these are in detail.table and detail.actors. Only humans can be assigned. Use existing column and option IDs, not labels as keys. Blank rows and tables with no columns are valid.

Text, number, actor, checkbox, date, datetime, select, multi_select, url and record are supported. Dates use YYYY-MM-DD. Date-times need an explicit offset. URL cells accept HTTP and HTTPS. Number formatting never rounds the stored value. Percentages use fractions; currency uses the column's currency code. Single actor cells still use an array, with at most one ID. Use only actors returned in get_record's detail.actors for the table. A record column's types list the record types it accepts; write an array of record IDs, at most one unless multiple is true. Rows return each reference as { entityType, entityId, title }; a null title is a record you cannot open, so keep its ID when you rewrite the cell.

Each row's title is its primary column cell (primaryColumnId: a text, number, url, select or date column; new tables use their first text column). Set primaryColumnId with create_table or update_table when the owner names the column that identifies rows.

Queries filter, sort and paginate on the server. Filters are ANDed, one per column. Use eq/neq for scalar values, gt/gte/lt/lte for numbers and dates, contains for text, any_of/none_of for option lists, actors and records, and is_empty/is_not_empty for unset cells. Record columns do not sort. Numeric zero and boolean false are not empty. Actor and single-select columns sort by visible names. Follow nextCursor without changing the query. Cursors do not provide a snapshot while other writers change rows.

Writes follow the substrate-records skill for requestId and approval. Read schemaVersion and row version from results. Send only changed cells in set; remove cells with clear. A stale version fails the entire batch. Read the current row and compare before trying another edit. Do not discard someone else's edits.

update_table patches metadata. A supplied columns or views list replaces that list; preserve existing IDs. Types and existing options cannot be removed. Add a new typed column instead of a destructive conversion. Row deletion uses delete_table_rows and waits for server-managed owner approval. share_record with the table ID changes direct human grants on the table and all rows; agents use their owner's access. Sharing runs at once, only in an interactive turn, when your owner asks for it. To delete a whole table, use delete_records with recordType table and its ID: the table goes with all its rows for good, it needs owner access, and it waits for your owner's approval. Do not empty a table row by row to delete it.

Use list_activity with the table ID to inspect who changed values; each change names its row in relatedEntityId and the cell values it changed, before and after. get_record on a row returns linked messages and contextual records in detail.linked; use list_related to page through all context, and sourceMessageId when creating a row from a message. Assignment does not grant access, send a notification, or start an agent turn.`,
  },
};

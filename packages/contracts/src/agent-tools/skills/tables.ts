import type { AppGuide } from "./guide.ts";

export const tablesGuide: AppGuide = {
  app: "tables",
  title: "Tables",
  purpose:
    "Tables, trackers, spreadsheets and lists the owner wants to maintain, with typed columns, saved views and assignments. Format a table to read or paste directly in a reply.",
  rules: [
    "Rows have stable IDs but no required title or name column. Never identify a row for mutation by its display text alone.",
    "Read column definitions before writing cells. A percentage is a fraction (0.25 means 25%). Currency is a number format with an explicit currency code.",
    "Patch only the cells the owner asked to change. An omitted cell stays unchanged; clear explicitly removes it. Assignments neither share records nor notify actors.",
    "Stale row or schema versions reject the whole batch. Read current values, compare the owner's intent, and do not blindly retry an overwrite.",
    "If several people or agents match the requested name, do not guess an assignee. Use an unambiguous identity from context or ask the owner which one they mean.",
  ],
  inputs: [
    "list_tables takes { query? }; returns tables with entityId and schemaVersion, and their columns when at most 5 match.",
    "get_table takes { tableId }; returns columns, formats, schemaVersion, views and available actors.",
    "query_table_rows takes { tableId, filters?, sort?, columnIds?, cursor?, limit? }; returns rows with entityId and version. Filters are ANDed; one per field. Actor and multi-select filters use any_of/none_of.",
    "mutate_table_rows takes { requestId, tableId, expectedSchemaVersion, mutations: [{ action: 'create', values: { [columnId]: value } } | { action: 'update', rowId, expectedVersion, set?, clear? }] }. Actor values are arrays of actor IDs.",
  ],
  skill: {
    id: "substrate-tables",
    name: "substrate-tables",
    description:
      "Use for user-defined trackers and tables: typed cells, number formats, saved views, assignments, filtering, pagination and safe versioned edits.",
    content: `# Tables

Find a table with list_tables and part of its name. The result carries the columns, so go straight to query_table_rows or mutate_table_rows. Call get_table only for saved views, members or the people and agents you can assign. Use existing column and option IDs, not labels as keys. Blank rows and tables with no columns are valid.

Text, number, actor, checkbox, date, datetime, select, multi_select and url are supported. Dates use YYYY-MM-DD. Date-times need an explicit offset. URL cells accept HTTP and HTTPS. Number formatting never rounds the stored value. Percentages use fractions; currency uses the column's currency code. Single actor cells still use an array, with at most one ID. Use only actors returned by get_table.

Queries filter, sort and paginate on the server. Filters are ANDed, one per column. Use eq/neq for scalar values, gt/gte/lt/lte for numbers and dates, contains for text, any_of/none_of for option lists and actors, and is_empty/is_not_empty for unset cells. Numeric zero and boolean false are not empty. Actor and single-select columns sort by visible names. Follow nextCursor without changing the query. Cursors do not provide a snapshot while other writers change rows.

For writes, use a new requestId per new action. Reuse it only to retry identical input after a transport failure. Read schemaVersion and row version from results. Send only changed cells in set; remove cells with clear. A stale version fails the entire batch. Read the current row and compare before trying another edit. Do not discard someone else's edits.

update_table patches metadata. A supplied columns or views list replaces that list; preserve existing IDs. Types and existing options cannot be removed. Add a new typed column instead of a destructive conversion. Row deletion uses delete_table_rows and waits for server-managed owner approval. share_table changes direct human grants on the table and all rows; agents use their owner's access. Sharing waits for server-managed owner approval.

Use list_table_activity to inspect who changed values. get_table_row returns linked messages and contextual records that you can open; use sourceMessageId when creating a row from a message. Assignment does not grant access, send a notification, or start an agent turn.`,
  },
};

import {
  canTitleRows,
  primaryColumnTypes,
  type CellValue,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import type { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { tableRows } from "./schema";
import { and, eq, sql } from "drizzle-orm";

/** `entities.title` holds at most this many characters. */
const titleLength = 500;

/**
 * A row's title: its primary cell as trimmed text, or "" when the table has no primary column or
 * the cell is empty. A select cell titles the row with its option's name.
 */
export function rowTitle(primary: TableColumn | undefined, value: CellValue | undefined) {
  if (!primary || value === undefined || !canTitleRows(primary)) return "";
  const text =
    primary.type === "select"
      ? (primary.options.find((option) => option.id === value)?.name ?? "")
      : String(value);
  // oxlint-disable-next-line typescript/no-misused-spread -- PostgreSQL counts code points, so the title is cut at a code point.
  return [...text.trim()].slice(0, titleLength).join("");
}

/** The table's primary column, after checking that it can title rows. */
export function primaryColumn(columns: TableColumn[], primaryColumnId: string | null) {
  if (primaryColumnId === null) return undefined;
  const column = columns.find((item) => item.id === primaryColumnId);
  if (!column)
    throw new ValidationError(`Column ${primaryColumnId} is not in this table. Reload its schema.`);
  if (!canTitleRows(column))
    throw new ValidationError(
      `A ${column.type} column cannot title rows. Choose a ${primaryColumnTypes.join(", ")} column.`,
    );
  return column;
}

/**
 * Sets every row's title from its primary cell, after the primary column or its option names
 * change. Runs in the caller's transaction, which has claimed the table.
 */
export async function retitleRows(
  ctx: RepositoryContext,
  tableId: string,
  primary: TableColumn | undefined,
) {
  const { organizationId } = ctx.scope;
  const rows = await ctx.db
    .select({
      entityId: tableRows.entityId,
      value: primary ? sql<string | null>`${tableRows.values} ->> ${primary.id}` : sql<null>`NULL`,
    })
    .from(tableRows)
    .where(and(eq(tableRows.organizationId, organizationId), eq(tableRows.tableEntityId, tableId)));
  if (!rows.length) return;
  const titles = rows.map((row) => ({
    entity_id: row.entityId,
    title: rowTitle(primary, row.value ?? undefined),
  }));
  await ctx.db.execute(sql`UPDATE entities e
    SET title = v.title, updated_at = now()
    FROM jsonb_to_recordset(${JSON.stringify(titles)}::jsonb) AS v(entity_id uuid, title text)
    WHERE e.organization_id = ${organizationId} AND e.entity_id = v.entity_id
      AND e.title IS DISTINCT FROM v.title`);
}

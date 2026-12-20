import type { TableColumn } from "@substrate/contracts/tables/input";

import { rowTitle } from "../../core/objects/dynamic/titles";
import type { RepositoryContext } from "../../core/repository-context";
import { tableRows } from "./schema";
import { and, eq, sql } from "drizzle-orm";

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

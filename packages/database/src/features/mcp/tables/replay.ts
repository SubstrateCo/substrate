import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { JsonValue } from "@substrate/contracts/json";
import { cellReferences } from "@substrate/contracts/tables/input";

import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { tablesRepository } from "../../tables/repository";

/** Stored cells can contain titles, notes and lookups readable only when the write ran. */
export async function requireTableRowReplay(ctx: RepositoryContext, output: JsonValue) {
  const result = mcpTools.mutate_custom_rows.output.parse(output);
  if (result.recordIds) return;
  const tables = tablesRepository(ctx);
  const table = await tables.get(result.tableId);
  const lookups = table.columns.filter((column) => column.type === "lookup");
  const references = new Set<string>();
  for (const { detail: row } of result.records) {
    for (const value of Object.values(row.values)) {
      for (const item of cellReferences(value))
        if (item.title !== null || item.note !== undefined) references.add(item.entityId);
    }
    if (lookups.length) {
      const current = await tables.getRow(result.tableId, row.entityId);
      for (const column of lookups)
        if (row.values[column.id] !== current.values[column.id]) throw new AccessDeniedError();
    }
  }
  if (references.size) await ctx.requireAccessAll([...references], "view");
}

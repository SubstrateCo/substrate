import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { tablesRepository } from "../../tables/repository";
import { linkSummary } from "../records/links";

/** A list of at most this many tables carries their columns. */
const tablesWithColumns = 5;

export function mcpTableTools(ctx: RepositoryContext, identity: SessionIdentity) {
  const tables = tablesRepository(ctx);
  return {
    async list(input: McpInput<"list_tables">) {
      const query = input.query?.toLowerCase();
      const found = (await tables.list()).filter(
        (table) => !query || table.name.toLowerCase().includes(query),
      );
      if (found.length > tablesWithColumns) return { items: found, nextCursor: null };
      // The list holds only tables the agent can view, so their columns need no second check.
      const columns = await tables.columnsOfTables(found.map((table) => table.entityId));
      return {
        items: found.map((table) => ({ ...table, columns: columns.get(table.entityId) ?? [] })),
        nextCursor: null,
      };
    },
    get: async ({ tableId }: { tableId: string }) => ({
      table: await tables.get(tableId),
      // get checked that the agent can view the table.
      actors: await tables.workspaceActors(),
    }),
    query: async (input: McpInput<"query_table_rows">) => {
      const { rows, ...page } = await tables.query(input);
      return { items: rows, ...page };
    },
    row: async (input: { tableId: string; rowId: string }) => ({
      ...(await tables.getRow(input.tableId, input.rowId)),
      linked: await linkSummary(ctx, identity, input.rowId),
    }),
    create: (input: McpInput<"create_table">) => tables.create(input),
    update: (input: McpInput<"update_table">) => tables.update(input),
    mutate: (input: McpInput<"mutate_table_rows"> | McpInput<"delete_table_rows">) =>
      tables.mutate(input),
  };
}

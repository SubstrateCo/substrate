import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { tablesRepository } from "../tables/repository";
import { linkSummary } from "./links";

export function mcpTableTools(ctx: RepositoryContext, identity: SessionIdentity) {
  const tables = tablesRepository(ctx);
  return {
    list: async () => ({ tables: await tables.list() }),
    get: async ({ tableId }: McpInput<"get_table">) => ({
      table: await tables.get(tableId),
      actors: await tables.availableActors(tableId),
    }),
    query: (input: McpInput<"query_table_rows">) => tables.query(input),
    row: async (input: McpInput<"get_table_row">) => ({
      ...(await tables.getRow(input.tableId, input.rowId)),
      linked: await linkSummary(ctx, identity, input.rowId),
    }),
    create: (input: McpInput<"create_table">) => tables.create(input),
    update: (input: McpInput<"update_table">) => tables.update(input),
    mutate: (input: McpInput<"mutate_table_rows"> | McpInput<"delete_table_rows">) =>
      tables.mutate(input),
    share: (input: McpInput<"share_table">) => tables.share(input),
    activity: async (input: McpInput<"list_table_activity">) => ({
      items: (await tables.activity(input.tableId, input.after)).map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
    }),
  };
}

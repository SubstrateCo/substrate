import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { listActivity } from "../activity/activity";
import { tablesRepository } from "../tables/repository";
import { linkSummary } from "./links";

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
      if (found.length > tablesWithColumns) return { tables: found };
      return {
        tables: await Promise.all(
          found.map(async (table) => ({
            ...table,
            columns: (await tables.get(table.entityId)).columns,
          })),
        ),
      };
    },
    get: async ({ tableId }: { tableId: string }) => ({
      table: await tables.get(tableId),
      actors: await tables.availableActors(tableId),
    }),
    query: (input: McpInput<"query_table_rows">) => tables.query(input),
    row: async (input: { tableId: string; rowId: string }) => ({
      ...(await tables.getRow(input.tableId, input.rowId)),
      linked: await linkSummary(ctx, identity, input.rowId),
    }),
    create: (input: McpInput<"create_table">) => tables.create(input),
    update: (input: McpInput<"update_table">) => tables.update(input),
    mutate: (input: McpInput<"mutate_table_rows"> | McpInput<"delete_table_rows">) =>
      tables.mutate(input),
    share: (input: McpInput<"share_table">) => tables.share(input),
    async activity(input: McpInput<"list_table_activity">) {
      await tables.get(input.tableId);
      const page = await listActivity(ctx, input.tableId, {
        after: input.after,
        userId: identity.userId,
      });
      return {
        items: page.items.map((item) => ({
          id: item.id,
          rowEntityId: item.relatedEntityId ?? null,
          actorEntityId: item.actorEntityId,
          action: item.action,
          changes: item.changes ?? { before: null, after: null },
          createdAt: item.createdAt,
        })),
      };
    },
  };
}

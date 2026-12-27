import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { createTable } from "@substrate/contracts/tables/input";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { tablesRepository } from "../../tables/repository";
import { linkSummary } from "../records/links";
import { configureTable } from "./configuration";

/** A list of at most this many tables carries their columns. */
const tablesWithColumns = 5;

export function mcpTableTools(ctx: RepositoryContext, identity: SessionIdentity) {
  const tables = tablesRepository(ctx);
  return {
    async list(input: McpInput<"list_custom_tables">) {
      const query = input.query?.toLowerCase();
      const found = (await tables.list()).filter(
        (table) =>
          !query ||
          [
            table.name,
            ...table.aliases,
            ...table.terms.flatMap((term) => [term.name, term.definition]),
          ].some((value) => value.toLowerCase().includes(query)),
      );
      if (found.length > tablesWithColumns) return { items: found, nextCursor: null };
      const columns = await tables.columnsOfTables(found.map((table) => table.entityId));
      return {
        items: found.map((table) => ({ ...table, columns: columns.get(table.entityId) ?? [] })),
        nextCursor: null,
      };
    },
    get: async ({ tableId }: { tableId: string }) => ({
      table: await tables.get(tableId),
      actors: await tables.workspaceActors(),
    }),
    query: async (input: McpInput<"query_custom_rows">) => {
      const { rows, ...page } = await tables.query(input);
      return { items: rows, ...page };
    },
    row: async (input: { tableId: string; rowId: string }) => ({
      ...(await tables.getRow(input.tableId, input.rowId)),
      linked: await linkSummary(ctx, identity, input.rowId),
    }),
    create: async (input: McpInput<"create_custom_table">) => {
      if (!input.records) {
        const { records: _, ...single } = input;
        return tables.create(createTable.parse(single));
      }
      return ctx.transaction(async (tx) => {
        const records = [];
        for (const item of input.records!)
          records.push(await tablesRepository(tx).create({ ...item, requestId: input.requestId }));
        return { ...records[0]!, records };
      });
    },
    update: (input: McpInput<"configure_custom_table">, approved: boolean) =>
      configureTable(ctx, input, approved),
    mutate: (input: McpInput<"mutate_custom_rows"> | McpInput<"delete_custom_rows">) => {
      const patch = "patch" in input ? input.patch : undefined;
      const mutations = patch
        ? patch.rows.map((row) => ({
            action: "update" as const,
            ...row,
            set: patch.set,
            clear: patch.clear,
            referenceNotes: patch.referenceNotes,
          }))
        : input.mutations!;
      return tables.mutate({
        requestId: input.requestId,
        tableId: input.tableId,
        expectedSchemaVersion: input.expectedSchemaVersion,
        mutations,
      });
    },
  };
}

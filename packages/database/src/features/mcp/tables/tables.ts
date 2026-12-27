import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import { createTable } from "@substrate/contracts/tables/input";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { tablesRepository } from "../../tables/repository";
import { jsonCursor } from "../pagination";
import { linkSummary } from "../records/links";
import { configureTable } from "./configuration";
import { z } from "zod";

const tableListCursor = z.strictObject({ name: z.string(), id: z.uuid() });

export function mcpTableTools(ctx: RepositoryContext, identity: SessionIdentity) {
  const tables = tablesRepository(ctx);
  return {
    async list(input: McpInput<"list_custom_tables">): Promise<McpOutput<"list_custom_tables">> {
      const position = jsonCursor(ctx.scope, "list_custom_tables", input, tableListCursor);
      const { rows, includeColumns } = await tables.listPage({
        query: input.query,
        after: position.value,
        limit: input.limit,
      });
      const items = rows.slice(0, input.limit);
      const last = rows.length > input.limit ? items.at(-1) : undefined;
      const nextCursor = position.next(last && { name: last.name, id: last.entityId });
      if (!includeColumns) return { items, nextCursor };
      const columns = await tables.columnsOfTables(items.map((table) => table.entityId));
      return {
        items: items.map((table) => ({ ...table, columns: columns.get(table.entityId) ?? [] })),
        nextCursor,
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
        const { records: _, returning, ...single } = input;
        if (returning !== "ids") return tables.create(createTable.parse(single));
        const receipt = await tables.create(createTable.parse(single), "ids");
        return {
          records: [],
          recordIds: [receipt.entityId],
          versions: [{ recordId: receipt.entityId, schemaVersion: receipt.schemaVersion }],
        };
      }
      return ctx.transaction(async (tx) => {
        const records = [];
        const versions = [];
        for (const item of input.records!) {
          const raw = { ...item, requestId: input.requestId };
          if (input.returning === "ids") {
            const receipt = await tablesRepository(tx).create(raw, "ids");
            versions.push({ recordId: receipt.entityId, schemaVersion: receipt.schemaVersion });
          } else {
            const detail = await tablesRepository(tx).create(raw);
            records.push({ recordId: detail.entityId, detail });
          }
        }
        return input.returning === "ids"
          ? { records: [], recordIds: versions.map((receipt) => receipt.recordId), versions }
          : { records };
      });
    },
    update: (input: McpInput<"configure_custom_table">, approved: boolean) =>
      configureTable(ctx, input, approved),
    mutate: async (input: McpInput<"mutate_custom_rows"> | McpInput<"delete_custom_rows">) => {
      const patch = "patch" in input ? input.patch : undefined;
      const mutations = patch
        ? patch.rows.map((row) => ({
            action: "update" as const,
            ...row,
            set: patch.set,
            clear: patch.clear,
            referenceNotes: patch.referenceNotes,
          }))
        : input.updates!;
      const result = await tables.mutate({
        requestId: input.requestId,
        tableId: input.tableId,
        expectedSchemaVersion: input.expectedSchemaVersion,
        mutations,
      });
      const { rows, ...receipt } = result;
      return input.returning === "ids"
        ? {
            ...receipt,
            records: [],
            recordIds: [...rows.map((row) => row.entityId), ...result.deletedRowIds],
            versions: rows.map((row) => ({ recordId: row.entityId, version: row.version })),
          }
        : { ...receipt, records: rows.map((detail) => ({ recordId: detail.entityId, detail })) };
    },
  };
}

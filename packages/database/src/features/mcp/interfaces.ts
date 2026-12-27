import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import type { InterfaceDetail } from "@substrate/contracts/interfaces";
import {
  createInterface,
  describeComponents,
  type InterfaceDefinition,
  inspectTree,
  updateInterface,
} from "@substrate/contracts/interfaces";

import type { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { interfaceRepository, requireSources } from "../interfaces/repository";
import { tablesRepository } from "../tables/repository";
import { jsonCursor } from "./pagination";
import { z } from "zod";

const interfaceListCursor = z.strictObject({ name: z.string(), id: z.uuid() });

/** Raw source is authoring material, including static text. Check every declared dependency. */
async function requireInterfaceSourceAccess(ctx: RepositoryContext, detail: InterfaceDetail) {
  const ids = [...new Set(detail.definition.sources.map((source) => source.tableId))];
  if (ids.length) await ctx.requireAccessAll(ids, "view", { type: "table" });
  return detail;
}

export type PreparePreview = (
  definition: InterfaceDefinition,
  tables: ReturnType<typeof tablesRepository>,
) => Promise<void>;

export function mcpInterfaceTools(ctx: RepositoryContext, prepare?: PreparePreview) {
  const interfaces = interfaceRepository(ctx);
  return {
    async components({ query }: McpInput<"describe_interface_components">) {
      return describeComponents(query);
    },
    async preview(input: McpInput<"preview_interface">) {
      const definition = input.definition ?? (await interfaces.get(input.interfaceId!)).definition;
      await requireSources(ctx, definition);
      if (!prepare) {
        if (definition.root && input.viewport === "check") return inspectTree(definition.root);
        throw new ValidationError("Use a home desktop with preview support.");
      }
      // Keep row data and script source out of the tool result. Rendering runs after commit.
      await prepare(definition, tablesRepository(ctx));
      return { total: 0, counts: {}, issues: [] };
    },
    async list(input: McpInput<"list_interfaces">) {
      const position = jsonCursor(ctx.scope, "list_interfaces", input, interfaceListCursor);
      const rows = await interfaces.listPage({
        query: input.query,
        after: position.value,
        limit: input.limit,
      });
      const items = rows.slice(0, input.limit);
      const last = rows.length > input.limit ? items.at(-1) : undefined;
      return {
        items,
        nextCursor: position.next(last && { name: last.name, id: last.interfaceId }),
      };
    },
    async get(interfaceId: string) {
      return requireInterfaceSourceAccess(ctx, await interfaces.get(interfaceId));
    },
    async create(input: McpInput<"create_interfaces">) {
      if (!input.records) {
        const { records: _, returning, ...single } = input;
        const detail = await interfaces.create(createInterface.parse(single));
        return returning === "ids"
          ? {
              records: [],
              recordIds: [detail.interfaceId],
              versions: [{ recordId: detail.interfaceId, version: detail.version }],
            }
          : detail;
      }
      return ctx.transaction(async (tx) => {
        const records = [];
        for (const item of input.records!) {
          const detail = await interfaceRepository(tx).create({
            ...item,
            requestId: input.requestId,
          });
          records.push({ recordId: detail.interfaceId, detail });
        }
        return input.returning === "ids"
          ? {
              records: [],
              recordIds: records.map((record) => record.recordId),
              versions: records.map(({ recordId, detail }) => ({
                recordId,
                version: detail.version,
              })),
            }
          : { records };
      });
    },
    async update(input: McpInput<"update_interfaces">) {
      if (!input.updates) {
        const { updates: _, returning, ...single } = input;
        const detail = await interfaces.update(updateInterface.parse(single));
        return returning === "ids"
          ? {
              records: [],
              recordIds: [detail.interfaceId],
              versions: [{ recordId: detail.interfaceId, version: detail.version }],
            }
          : detail;
      }
      return ctx.transaction(async (tx) => {
        const records = [];
        for (const item of input.updates!) {
          const detail = await interfaceRepository(tx).update({
            ...item,
            requestId: input.requestId,
          });
          records.push({ recordId: detail.interfaceId, detail });
        }
        return input.returning === "ids"
          ? {
              records: [],
              recordIds: records.map((record) => record.recordId),
              versions: records.map(({ recordId, detail }) => ({
                recordId,
                version: detail.version,
              })),
            }
          : { records };
      });
    },
  };
}

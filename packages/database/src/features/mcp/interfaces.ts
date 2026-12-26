import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import type { InterfaceDetail } from "@substrate/contracts/interfaces";
import {
  describeComponents,
  type InterfaceDefinition,
  inspectTree,
} from "@substrate/contracts/interfaces";

import type { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { interfaceRepository, requireSources } from "../interfaces/repository";
import { tablesRepository } from "../tables/repository";

/** Raw source is authoring material, including static text. Check every declared dependency. */
export async function requireInterfaceSourceAccess(
  ctx: RepositoryContext,
  detail: InterfaceDetail,
) {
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
    async list({ query }: McpInput<"list_interfaces">) {
      const needle = query?.toLowerCase();
      const items = (await interfaces.list()).filter(
        (item) =>
          !needle ||
          [item.name, item.description].some((text) => text.toLowerCase().includes(needle)),
      );
      return { items, nextCursor: null };
    },
    async get(interfaceId: string) {
      return requireInterfaceSourceAccess(ctx, await interfaces.get(interfaceId));
    },
    async create(input: McpInput<"create_interface">) {
      return requireInterfaceSourceAccess(ctx, await interfaces.create(input));
    },
    async update(input: McpInput<"update_interface">) {
      return requireInterfaceSourceAccess(ctx, await interfaces.update(input));
    },
  };
}

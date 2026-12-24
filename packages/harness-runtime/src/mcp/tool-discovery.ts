import type {
  JsonObject,
  ToolDescriptor,
  ToolProvider,
} from "@substrate/contracts/harness-runtime";
import {
  executeTool,
  searchOperations,
  searchTool,
  selectOperation,
} from "@substrate/contracts/harness-runtime/discovery";

/**
 * A lease's operations and the tools it publishes: the provider's direct tools, plus search and
 * execute when some operations are reachable only through them.
 */
export function toolDiscovery<Binding>(provider: ToolProvider<Binding>, names: readonly string[]) {
  const operations = new Map(
    names.flatMap((name) => {
      const tool = provider.describe(name);
      return tool ? [[name, tool] as const] : [];
    }),
  );
  const config = provider.discovery;
  if (!config) return { operations, publicTools: operations };
  const publicTools = new Map<string, ToolDescriptor>(
    [...operations].filter(([name]) => config.direct.includes(name)),
  );
  if (publicTools.size === operations.size) return { operations, publicTools };
  if (
    config.search === config.execute ||
    publicTools.has(config.search) ||
    publicTools.has(config.execute)
  )
    throw new Error("Discovery names conflict with direct tools.");
  publicTools.set(config.search, searchTool);
  publicTools.set(config.execute, executeTool);
  const catalog = config.catalog?.([...operations.keys()]);
  return {
    operations,
    publicTools,
    search: config.search,
    execute: config.execute,
    discover: (input: JsonObject) => searchOperations(operations, input, undefined, catalog),
  };
}

export function selectedOperation(
  operations: ReadonlyMap<string, ToolDescriptor>,
  input: JsonObject,
) {
  return selectOperation(operations, input);
}

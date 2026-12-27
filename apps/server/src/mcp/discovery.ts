import { operationCatalog, type ToolDefinition } from "@substrate/contracts/agent-tools/tools";
import {
  externalExecuteInput,
  externalToolSchemas,
} from "@substrate/contracts/external-assistants";
import type { JsonObject } from "@substrate/contracts/harness-runtime";
import {
  executeTool,
  operationSchemas,
  searchOperations as searchCatalog,
  searchTool,
  type DiscoverableTool,
} from "@substrate/contracts/harness-runtime/discovery";

import { z } from "zod";

/**
 * search and execute of the desktop's loopback MCP server, shared with it, so the same guidance
 * text holds for both. They reach the server tools an assistant may call.
 */
export const discoveryTools = {
  search: searchTool,
  execute: {
    ...executeTool,
    input: externalExecuteInput,
    description:
      "Run one operation by exact name and input object. Load its schema with search first. This is a typed call, not JavaScript. The operation's access, approval and retry rules apply. If you are working on an inbox item, pass itemId so any approval request appears in that item's thread.",
    output: z.record(z.string(), z.json()),
  },
} satisfies Record<string, ToolDefinition>;

const discoverable = new WeakMap<ToolDefinition, DiscoverableTool>();

/**
 * A tool as search reads it. Object-root outputs include unions: clients read their fields. Its
 * schemas name the assistants' own tools where an agent's name tools of the local folder.
 */
function discoverableTool(tool: ToolDefinition) {
  let found = discoverable.get(tool);
  if (!found) {
    found = {
      title: tool.title,
      description: tool.description,
      input: tool.input,
      output: tool.output instanceof z.ZodObject ? tool.output : undefined,
      schemas: externalToolSchemas(tool),
    };
    discoverable.set(tool, found);
  }
  return found;
}

/** A tool's input and output JSON Schemas, built once per definition. */
export function toolSchemas(tool: ToolDefinition) {
  return operationSchemas(discoverableTool(tool));
}

const catalogs = new WeakMap<
  ReadonlyMap<string, ToolDefinition>,
  {
    tools: Map<string, DiscoverableTool>;
    index: ReturnType<typeof operationCatalog>;
  }
>();

/** The shared search over a catalog of server tools. `unavailable` words a name it lacks. */
export function searchOperations(
  operations: ReadonlyMap<string, ToolDefinition>,
  input: JsonObject,
  unavailable: (name: string) => string,
) {
  let catalog = catalogs.get(operations);
  if (!catalog) {
    catalog = {
      tools: new Map([...operations].map(([name, tool]) => [name, discoverableTool(tool)])),
      index: operationCatalog([...operations.keys()]),
    };
    catalogs.set(operations, catalog);
  }
  return searchCatalog(catalog.tools, input, unavailable, catalog.index);
}

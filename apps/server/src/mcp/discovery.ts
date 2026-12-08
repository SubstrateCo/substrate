import type { ToolDefinition } from "@substrate/contracts/agent-tools/tools";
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
      "Run one operation by exact name and input object. Load its schema with search first. This is a typed call, not JavaScript. The operation's access, approval and retry rules apply. Pass itemId, the inbox item you work on: a call that waits for your owner's approval shows in that item's thread, and a call that runs only for your owner's own request needs an open item from your owner.",
    output: z.record(z.string(), z.json()),
  },
} satisfies Record<string, ToolDefinition>;

const discoverable = new WeakMap<ToolDefinition, DiscoverableTool>();

/**
 * A tool as search reads it. Only an object output is published: clients read its fields. Its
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

const catalogs = new WeakMap<ReadonlyMap<string, ToolDefinition>, Map<string, DiscoverableTool>>();

/** The shared search over a catalog of server tools. `unavailable` words a name it lacks. */
export function searchOperations(
  operations: ReadonlyMap<string, ToolDefinition>,
  input: JsonObject,
  unavailable: (name: string) => string,
) {
  let catalog = catalogs.get(operations);
  if (!catalog) {
    catalog = new Map([...operations].map(([name, tool]) => [name, discoverableTool(tool)]));
    catalogs.set(operations, catalog);
  }
  return searchCatalog(catalog, input, unavailable);
}

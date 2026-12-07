import type { ToolDefinition } from "@substrate/contracts/agent-tools/tools";
import { ValidationError } from "@substrate/database";

import { z } from "zod";

/**
 * search and execute, with the names, inputs and results of the desktop's loopback MCP server, so
 * the same guidance text holds for both. They reach the server tools an assistant may call.
 */
export const searchInput = z.strictObject({
  query: z.string().trim().max(200).optional(),
  name: z.string().min(1).max(128).optional(),
  limit: z.number().int().min(1).max(8).default(5),
});

export const executeInput = z.strictObject({
  name: z.string().min(1).max(128),
  input: z.record(z.string(), z.json()),
});

const searchOutput = z.object({
  items: z.array(z.object({ name: z.string(), description: z.string() })),
  total: z.number().int(),
  truncated: z.boolean(),
  tool: z
    .object({
      name: z.string(),
      description: z.string(),
      inputSchema: z.record(z.string(), z.json()),
      outputSchema: z.record(z.string(), z.json()).optional(),
    })
    .optional(),
});

type SearchResult = z.output<typeof searchOutput>;

export const discoveryTools = {
  search: {
    title: "Find operations",
    description:
      "Find operations with query (up to 8 compact previews). Use name alone for one exact input/output schema before its first call. If truncated, narrow query. This searches definitions, not stored records.",
    input: searchInput,
    output: searchOutput,
    readOnly: true,
    destructive: false,
    idempotent: true,
  },
  execute: {
    title: "Execute operation",
    description:
      "Run one operation by exact name and input object. Load its schema with search first. This is a typed call, not JavaScript. The operation's access and retry rules apply.",
    input: executeInput,
    output: z.record(z.string(), z.json()),
    readOnly: false,
    destructive: true,
    idempotent: false,
  },
} satisfies Record<string, ToolDefinition>;

const schemas = new WeakMap<ToolDefinition, { input: object; output?: object }>();

/** A tool's input and output JSON Schemas, built once per definition. */
export function toolSchemas(tool: ToolDefinition) {
  let found = schemas.get(tool);
  if (!found) {
    found = {
      input: z.toJSONSchema(tool.input, { io: "input" }),
      // Only an object output is published: a client reads its fields as structured content.
      output:
        tool.output instanceof z.ZodObject
          ? z.toJSONSchema(tool.output, { io: "output" })
          : undefined,
    };
    schemas.set(tool, found);
  }
  return found;
}

/** Scores an operation for the search terms: a term in its name counts most. */
function score(name: string, tool: ToolDefinition, terms: string[]) {
  const text = `${tool.title} ${tool.description}`.toLowerCase();
  let total = 0;
  for (const term of terms) {
    if (name.includes(term)) total += 4;
    else if (text.includes(term)) total += 1;
  }
  return total;
}

/**
 * Finds operations. `name` alone returns that operation's schemas; `query` returns the
 * best-scoring previews in at most 4 KiB. `unavailable` explains a name that is not offered.
 */
export function searchOperations(
  operations: ReadonlyMap<string, ToolDefinition>,
  request: z.output<typeof searchInput>,
  unavailable: (name: string) => string,
): SearchResult {
  if (request.name !== undefined) {
    if (request.query !== undefined)
      throw new ValidationError("Use name alone for an exact schema.");
    const tool = operations.get(request.name);
    if (!tool) throw new ValidationError(unavailable(request.name));
    const { input, output } = toolSchemas(tool);
    return searchOutput.parse({
      items: [],
      total: 1,
      truncated: false,
      tool: {
        name: request.name,
        description: tool.description,
        inputSchema: input,
        outputSchema: output,
      },
    });
  }
  const terms = (request.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [...operations.entries()]
    .flatMap(([name, tool]) => {
      const points = score(name.toLowerCase(), tool, terms);
      return terms.length === 0 || points > 0 ? [{ name, tool, score: points }] : [];
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const items: SearchResult["items"] = [];
  let bytes = JSON.stringify({ items, total: matches.length, truncated: true }).length;
  for (const { name, tool } of matches.slice(0, request.limit)) {
    const item = { name, description: tool.description.slice(0, 240) };
    bytes += Buffer.byteLength(JSON.stringify(item), "utf8") + 1;
    if (bytes > 4096) break;
    items.push(item);
  }
  return { items, total: matches.length, truncated: items.length < matches.length };
}

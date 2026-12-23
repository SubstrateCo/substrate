import type { JsonObject, ToolDescriptor } from "./tools.ts";
import { z } from "zod";

/**
 * The compact discovery surface that MCP servers offer instead of every operation: `search` finds
 * operations and returns one operation's schemas, and `execute` runs one by name. Pure: callers
 * own the catalog, the dispatch and their error messages.
 */
export const discoveryLimits = {
  queryMaxCharacters: 200,
  nameMaxCharacters: 128,
  previewLimit: 8,
  defaultPreviewLimit: 5,
  descriptionMaxCharacters: 240,
  resultMaxBytes: 4_096,
  nameMatchWeight: 4,
} as const;

const {
  queryMaxCharacters,
  nameMaxCharacters,
  previewLimit,
  defaultPreviewLimit,
  descriptionMaxCharacters,
  resultMaxBytes,
  nameMatchWeight,
} = discoveryLimits;

export const searchInput = z.strictObject({
  query: z.string().trim().max(queryMaxCharacters).optional(),
  name: z.string().min(1).max(nameMaxCharacters).optional(),
  limit: z.number().int().min(1).max(previewLimit).default(defaultPreviewLimit),
});
export const executeInput = z.strictObject({
  name: z.string().min(1).max(nameMaxCharacters),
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
export type SearchResult = z.output<typeof searchOutput>;

/** What search reads of an operation. */
export type DiscoverableTool = Pick<
  ToolDescriptor,
  "title" | "description" | "input" | "inputError" | "output"
> & {
  /** JSON Schemas a caller adapted for its readers. Without them, built from input and output. */
  schemas?: OperationSchemas;
};

type OperationSchemas = {
  input: z.core.JSONSchema.JSONSchema;
  output?: z.core.JSONSchema.JSONSchema;
};

export const searchTool = {
  title: "Find operations",
  description:
    "Find operations with query (up to 8 compact previews). Use name alone for one exact input/output schema before its first call. If truncated, narrow query. This searches definitions, not stored records.",
  input: searchInput,
  output: searchOutput,
  preload: true,
  readOnly: true,
  destructive: false,
  idempotent: true,
} satisfies ToolDescriptor;

export const executeTool = {
  title: "Execute operation",
  description:
    "Run one operation by exact name and input object. Load its schema with discovery first. This is a typed call, not JavaScript. The operation's access, approval and retry rules apply.",
  input: executeInput,
  preload: true,
  readOnly: false,
  destructive: true,
  idempotent: false,
} satisfies ToolDescriptor;

/** Input to search or execute that the caller can correct; the message says how. */
export class DiscoveryError extends Error {
  override readonly name = "DiscoveryError";
}

const unavailableOperation = () => "Operation unavailable on this session.";

const schemas = new WeakMap<DiscoverableTool, OperationSchemas>();

/** An operation's input and output JSON Schemas, built once per descriptor. */
export function operationSchemas(tool: DiscoverableTool) {
  let found = tool.schemas ?? schemas.get(tool);
  if (!found) {
    found = {
      input: z.toJSONSchema(tool.input, { io: "input" }),
      output: tool.output ? z.toJSONSchema(tool.output, { io: "output" }) : undefined,
    };
    schemas.set(tool, found);
  }
  return found;
}

const searchWords = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Match common plurals in operation names while preferring the requested spelling. */
function singularWord(word: string) {
  return word.replace(/([^aeiou])ies$/, "$1y").replace(/([^sui])s$/, "$1");
}

/**
 * Runs a search. `name` alone returns that operation's schemas; `query` returns the best-scoring
 * previews, a term in an operation's name counting most, in at most `resultMaxBytes`.
 * `unavailable` words the error for a name the catalog does not hold.
 */
export function searchOperations(
  operations: ReadonlyMap<string, DiscoverableTool>,
  input: JsonObject,
  unavailable: (name: string) => string = unavailableOperation,
): SearchResult {
  const request = searchInput.parse(input);
  if (request.name !== undefined) {
    if (request.query !== undefined)
      throw new DiscoveryError("Use name alone for exact schema lookup.");
    const tool = operations.get(request.name);
    if (!tool) throw new DiscoveryError(unavailable(request.name));
    const schema = operationSchemas(tool);
    return searchOutput.parse({
      items: [],
      total: 1,
      truncated: false,
      tool: {
        name: request.name,
        description: tool.description,
        inputSchema: schema.input,
        outputSchema: schema.output,
      },
    });
  }
  const terms = searchWords(request.query ?? "").map((term) => ({
    term,
    singular: singularWord(term),
  }));
  const ranked = [...operations]
    .flatMap(([name, tool]) => {
      const nameWords = searchWords(name);
      const words = `${tool.title} ${tool.description}`.toLowerCase();
      const score = terms.reduce((sum, { term, singular }) => {
        if (nameWords.includes(term)) return sum + nameMatchWeight;
        if (nameWords.some((word) => singularWord(word) === singular))
          return sum + nameMatchWeight - 1;
        if (nameWords.some((word) => word.includes(term))) return sum + 2;
        return sum + (words.includes(term) ? 1 : 0);
      }, 0);
      return !terms.length || score > 0 ? [{ name, tool, score }] : [];
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const result: SearchResult = { items: [], total: ranked.length, truncated: false };
  const encoder = new TextEncoder();
  for (const { name, tool } of ranked.slice(0, request.limit)) {
    result.items.push({ name, description: tool.description.slice(0, descriptionMaxCharacters) });
    if (encoder.encode(JSON.stringify(result)).length > resultMaxBytes) {
      result.items.pop();
      break;
    }
  }
  result.truncated = result.items.length < result.total;
  return result;
}

/** The operation an execute call names, with its input parsed by the operation's own schema. */
export function selectOperation<Tool extends DiscoverableTool>(
  operations: ReadonlyMap<string, Tool>,
  input: JsonObject,
) {
  const request = executeInput.parse(input);
  const tool = operations.get(request.name);
  if (!tool) throw new DiscoveryError(unavailableOperation());
  const parsed = tool.input.safeParse(request.input);
  if (!parsed.success) {
    if (tool.inputError) throw new DiscoveryError(tool.inputError(parsed.error));
    throw parsed.error;
  }
  return { name: request.name, input: parsed.data };
}

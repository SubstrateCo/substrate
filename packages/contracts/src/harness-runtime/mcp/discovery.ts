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
  names: z.array(z.string().min(1).max(nameMaxCharacters)).min(1).max(previewLimit).optional(),
  includeOutputSchema: z.boolean().optional(),
  subject: z.string().trim().min(1).max(nameMaxCharacters).optional(),
  category: z.string().trim().min(1).max(nameMaxCharacters).optional(),
  limit: z.number().int().min(1).max(previewLimit).default(defaultPreviewLimit),
});
export const executeInput = z.strictObject({
  name: z.string().min(1).max(nameMaxCharacters),
  input: z.record(z.string(), z.json()),
});
const operation = z.object({
  action: z.string(),
  name: z.string(),
  batchLimit: z.number().optional(),
  approval: z.string().optional(),
});

export type Operation = z.output<typeof operation>;
export interface DiscoveryCatalog {
  categories: ReadonlyMap<string, string>;
  subjects: ReadonlyMap<string, readonly Operation[]>;
  defaultCategory: string;
  featured: readonly string[];
}

const discoveredTool = z.object({
  name: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.json()),
  outputSchema: z.record(z.string(), z.json()).optional(),
});
const searchOutput = z.object({
  operations: z.array(operation).optional(),
  items: z.array(z.object({ name: z.string(), description: z.string() })),
  total: z.number().int(),
  truncated: z.boolean(),
  tool: discoveredTool.optional(),
  tools: z.array(discoveredTool).optional(),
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
    "Find operations with query (up to 8 previews). Use subject for supported actions and batch limits. Use name for one exact schema or names for up to 8; set includeOutputSchema:false for complete inputs only. Empty queries show workspace tools. Filter by category: workspace, app, configuration, runtime. Searches definitions, not stored records.",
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

const actionAliases = new Map(
  Object.entries({
    add: "create",
    insert: "create",
    edit: "update",
    patch: "update",
    change: "update",
    modify: "update",
    remove: "delete",
    restore: "archive",
    read: "get",
    show: "list",
    find: "search",
  }),
);

/** Only short action/subject requests constrain ranking; longer workflow text still uses search. */
function queryScope(query: string, catalog?: DiscoveryCatalog) {
  if (!catalog) return undefined;
  const words = searchWords(query).filter((word) => word !== "bulk" && word !== "batch");
  const subject = catalog.subjects.get(words.join(" "));
  if (subject) return subject;
  const action = words[0];
  if (!action) return undefined;
  const rest = words.slice(1).filter((word) => word !== "in" && word !== "a" && word !== "of");
  const scoped = catalog.subjects.get(rest.join(" "));
  if (!scoped) return undefined;
  const verb = actionAliases.get(action) ?? action;
  if (!scoped.length || scoped.some((entry) => entry.action === verb))
    return scoped.filter((entry) => entry.action === verb);
  // A known but unsupported operation must not suggest a different mutation.
  if (
    [
      "create",
      "delete",
      "update",
      "archive",
      "restore",
      "share",
      "attach",
      "link",
      "unlink",
    ].includes(verb)
  )
    return [];
  return undefined;
}

/**
 * Runs a search. `name` alone returns that operation's schemas; `query` returns the best-scoring
 * previews, a term in an operation's name counting most, in at most `resultMaxBytes`.
 * `unavailable` words the error for a name the catalog does not hold.
 */
export function searchOperations(
  operations: ReadonlyMap<string, DiscoverableTool>,
  input: JsonObject,
  unavailable: (name: string) => string | undefined = unavailableOperation,
  catalog?: DiscoveryCatalog,
): SearchResult {
  const request = searchInput.parse(input);
  if (request.name !== undefined || request.names !== undefined) {
    if (request.query !== undefined || request.subject || request.category)
      throw new DiscoveryError("Use name alone for exact schema lookup. Use names for a batch.");
    if (request.name !== undefined && request.names !== undefined)
      throw new DiscoveryError("Use either name or names, not both.");
    const tools = [...new Set(request.names ?? [request.name!])].map((name) => {
      const tool = operations.get(name);
      if (!tool) throw new DiscoveryError(unavailable(name) ?? unavailableOperation());
      const schema = operationSchemas(tool);
      return {
        name,
        description: tool.description,
        inputSchema: schema.input,
        ...(request.includeOutputSchema !== false && { outputSchema: schema.output }),
      };
    });
    return searchOutput.parse({
      items: [],
      total: tools.length,
      truncated: false,
      ...(request.names ? { tools } : { tool: tools[0] }),
    });
  }
  if (request.includeOutputSchema !== undefined)
    throw new DiscoveryError("Use includeOutputSchema only with name or names.");
  const query = request.query?.toLowerCase() ?? "";
  const topic = request.subject?.toLowerCase();
  if (topic) {
    if (request.query !== undefined || request.category)
      throw new DiscoveryError("Use subject alone for supported actions.");
    const actions = catalog?.subjects.get(topic)?.filter(({ name }) => operations.has(name)) ?? [];
    return { items: [], operations: actions, total: actions.length, truncated: false };
  }
  const terms = searchWords(query).map((term) => ({
    term,
    singular: singularWord(term),
  }));
  const scoped = queryScope(query, catalog);
  const category = request.category ?? (!terms.length ? catalog?.defaultCategory : undefined);
  const ranked = [...operations]
    .flatMap(([name, tool]) => {
      if (category && catalog?.categories.get(name) !== category) return [];
      if (scoped && !scoped.some((entry) => entry.name === name)) return [];
      if (!terms.length && catalog) {
        const index = catalog.featured.indexOf(name);
        return [{ name, tool, score: index < 0 ? 0 : catalog.featured.length - index }];
      }
      const nameWords = searchWords(name);
      const words = `${tool.title} ${tool.description}`.toLowerCase();
      const score = terms.reduce(
        (sum, { term, singular }) => {
          if (nameWords.includes(term)) return sum + nameMatchWeight;
          if (nameWords.some((word) => singularWord(word) === singular))
            return sum + nameMatchWeight - 1;
          if (nameWords.some((word) => word.includes(term))) return sum + 2;
          return sum + (words.includes(term) ? 1 : 0);
        },
        scoped ? nameMatchWeight : 0,
      );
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
  unavailable: (name: string) => string | undefined = unavailableOperation,
) {
  const request = executeInput.parse(input);
  const tool = operations.get(request.name);
  if (!tool) throw new DiscoveryError(unavailable(request.name) ?? unavailableOperation());
  const parsed = tool.input.safeParse(request.input);
  if (!parsed.success) {
    if (tool.inputError) throw new DiscoveryError(tool.inputError(parsed.error));
    throw parsed.error;
  }
  return { name: request.name, input: parsed.data };
}

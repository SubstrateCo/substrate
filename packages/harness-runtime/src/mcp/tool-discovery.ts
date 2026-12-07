import type {
  JsonObject,
  ToolDescriptor,
  ToolProvider,
} from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";
import { z } from "zod";

const {
  queryMaxCharacters,
  nameMaxCharacters,
  previewLimit,
  defaultPreviewLimit,
  descriptionMaxCharacters,
  resultMaxBytes,
  nameMatchWeight,
} = runtimeLimits.discovery;

const searchInput = z.strictObject({
  query: z.string().trim().max(queryMaxCharacters).optional(),
  name: z.string().min(1).max(nameMaxCharacters).optional(),
  limit: z.number().int().min(1).max(previewLimit).default(defaultPreviewLimit),
});
const executeInput = z.strictObject({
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

export function toolDiscovery<Binding>(provider: ToolProvider<Binding>, names: readonly string[]) {
  const operations = new Map(
    names.flatMap((name) => {
      const tool = provider.describe(name);
      return tool ? [[name, tool] as const] : [];
    }),
  );
  const config = provider.discovery;
  if (!config) return { operations, publicTools: operations };
  const publicTools = new Map([...operations].filter(([name]) => config.direct.includes(name)));
  if (publicTools.size === operations.size) return { operations, publicTools };
  if (
    config.search === config.execute ||
    publicTools.has(config.search) ||
    publicTools.has(config.execute)
  )
    throw new Error("Discovery names conflict with direct tools.");
  publicTools.set(config.search, {
    title: "Find operations",
    description:
      "Find operations with query (up to 8 compact previews). Use name alone for one exact input/output schema before its first call. If truncated, narrow query. This searches definitions, not stored records.",
    input: searchInput,
    output: searchOutput,
    preload: true,
    readOnly: true,
    destructive: false,
    idempotent: true,
  });
  publicTools.set(config.execute, {
    title: "Execute operation",
    description:
      "Run one operation by exact name and input object. Load its schema with discovery first. This is a typed call, not JavaScript. The operation's access, approval and retry rules apply.",
    input: executeInput,
    preload: true,
    readOnly: false,
    destructive: true,
    idempotent: false,
  });
  return { operations, publicTools, search: config.search, execute: config.execute };
}

export function discoverTools(operations: ReadonlyMap<string, ToolDescriptor>, input: JsonObject) {
  const request = searchInput.parse(input);
  if (request.name !== undefined) {
    if (request.query !== undefined) throw new Error("Use name alone for exact schema lookup.");
    const tool = operations.get(request.name);
    if (!tool) throw new Error("Operation unavailable on this session.");
    return searchOutput.parse({
      items: [],
      total: 1,
      truncated: false,
      tool: {
        name: request.name,
        description: tool.description,
        inputSchema: z.toJSONSchema(tool.input, { io: "input" }),
        outputSchema: tool.output ? z.toJSONSchema(tool.output, { io: "output" }) : undefined,
      },
    });
  }
  const terms = (request.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const ranked = [...operations]
    .flatMap(([name, tool]) => {
      const words = `${name} ${tool.title} ${tool.description}`.toLowerCase();
      const score = terms.reduce((sum, term) => {
        if (name.toLowerCase().includes(term)) return sum + nameMatchWeight;
        return sum + (words.includes(term) ? 1 : 0);
      }, 0);
      return !terms.length || score > 0 ? [{ name, tool, score }] : [];
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const result: z.output<typeof searchOutput> = {
    items: [],
    total: ranked.length,
    truncated: false,
  };
  for (const { name, tool } of ranked.slice(0, request.limit)) {
    result.items.push({ name, description: tool.description.slice(0, descriptionMaxCharacters) });
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > resultMaxBytes) {
      result.items.pop();
      break;
    }
  }
  result.truncated = result.items.length < result.total;
  return result;
}

export function selectedOperation(
  operations: ReadonlyMap<string, ToolDescriptor>,
  input: JsonObject,
) {
  const request = executeInput.parse(input);
  const tool = operations.get(request.name);
  if (!tool) throw new Error("Operation unavailable on this session.");
  return { name: request.name, input: tool.input.parse(request.input) };
}

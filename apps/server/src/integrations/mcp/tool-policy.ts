import { googleWorkspaceProducts } from "@substrate/contracts/mcp-connections/google";

import { ManagedMcpTransportError } from "./egress";
import type { CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import type {
  jsonSchemaValidator,
  JsonSchemaType,
} from "@modelcontextprotocol/sdk/validation/types.js";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import Ajv2020 from "ajv/dist/2020.js";
import { z } from "zod";

export type RemoteTool = {
  name: string;
  description?: string;
  inputSchema: JsonSchemaType;
  readOnly: boolean;
  reviewedWrite?: boolean;
};

export function isManagedTool(tool: RemoteTool) {
  return tool.readOnly || tool.reviewedWrite === true;
}

// Only server-reviewed product endpoints may opt in. Never copy flags from tools/list.
export const providerWrites: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries(googleWorkspaceProducts).map(([service, product]) => [
    product.endpoint,
    new Set(product.writes.flatMap((name) => [name, `${service}.${name}`])),
  ]),
);

export type ToolArguments = NonNullable<CallToolRequest["params"]["arguments"]>;

const providerReads = new Map([
  [
    "https://mcp.exa.ai/mcp",
    new Set([
      "web_search_exa",
      "web_fetch_exa",
      "web_search_advanced_exa",
      "company_research_exa",
      "crawling_exa",
    ]),
  ],
]);
const googleHosts = new Set(
  Object.values(googleWorkspaceProducts).map((product) => new URL(product.endpoint).hostname),
);

for (const [service, product] of Object.entries(googleWorkspaceProducts)) {
  providerReads.set(
    product.endpoint,
    new Set(product.tools.flatMap((name) => [name, `${service}.${name}`])),
  );
}

export function isReadOnlyTool(
  endpoint: string,
  tool: { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } },
): boolean {
  if (tool.annotations?.destructiveHint === true || tool.annotations?.readOnlyHint === false) {
    return false;
  }
  if (!tool.name || tool.name.length > 200) return false;
  const reviewed = providerReads.get(endpoint);
  if (reviewed) return reviewed.has(tool.name);
  // A custom URL with different casing or path must not fall back to provider hints.
  if (googleHosts.has(new URL(endpoint).hostname)) return false;
  // Generic dispatch and code execution cannot be classified by an outer read-only hint.
  if (
    /(^|[_./-])(execute|eval|run|proxy|dispatch|request|batch|call|script|sql|shell|code|http|fetch)([_./-]|$)/i.test(
      tool.name,
    )
  ) {
    return false;
  }
  return tool.annotations?.readOnlyHint === true;
}

type SchemaValue = z.infer<ReturnType<typeof z.json>>;
const unsupportedKeywords = new Set(["pattern", "patternProperties", "$async", "$id"]);

function inspectSchema(value: SchemaValue, depth = 0, budget = { nodes: 0 }): void {
  if (++budget.nodes > 2048 || depth > 20) throw new ManagedMcpTransportError("schema");
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Parsed JSON is a recursive primitive/object union.
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    // Remote references and untrusted regular expressions are not executed by the gateway.
    const reference = key === "$ref" ? z.string().safeParse(child) : undefined;
    const unsafeReference =
      reference && (!reference.success || !/^#\/(\$defs|definitions)\//.test(reference.data));
    if (unsupportedKeywords.has(key) || unsafeReference) {
      throw new ManagedMcpTransportError("schema");
    }
    inspectSchema(child, depth + 1, budget);
  }
}

function compileSchema<T>(schema: JsonSchemaType) {
  if (JSON.stringify(schema).length > 32_768) {
    throw new ManagedMcpTransportError("schema");
  }
  inspectSchema(z.json().parse(schema));
  try {
    const options = { strict: false, allErrors: false, validateFormats: true };
    const ajv =
      "$schema" in schema && schema.$schema === "https://json-schema.org/draft/2020-12/schema"
        ? new Ajv2020(options)
        : new Ajv(options);
    addFormats(ajv);
    return ajv.compile<T>(schema);
  } catch {
    throw new ManagedMcpTransportError("schema");
  }
}

export const boundedSchemaValidator: jsonSchemaValidator = {
  getValidator<T>(schema: JsonSchemaType) {
    const validate = compileSchema<T>(schema);
    // oxlint-disable-next-line deslop/no-unknown-parameters -- SDK boundary; the compiled validator checks untrusted output.
    return (input: unknown) =>
      validate(input)
        ? { valid: true as const, data: input, errorMessage: undefined }
        : { valid: false as const, data: undefined, errorMessage: "Invalid upstream result." };
  },
};

export function assertSchemaUnchanged(
  expected: JsonSchemaType | undefined,
  actual: JsonSchemaType,
): void {
  if (expected && JSON.stringify(expected) !== JSON.stringify(actual)) {
    throw new ManagedMcpTransportError("schema_changed");
  }
}

export function validateToolArguments(schema: JsonSchemaType, args: ToolArguments): void {
  if (
    ["requestState", "inputResponses", "inputRequests", "_meta"].some((key) =>
      Object.hasOwn(args, key),
    )
  )
    throw new ManagedMcpTransportError("reserved_arguments");
  if (schema.type !== "object") throw new ManagedMcpTransportError("schema");
  if (Buffer.byteLength(JSON.stringify(args)) > 65_536) {
    throw new ManagedMcpTransportError("arguments_size");
  }
  if (!compileSchema(schema)(args)) throw new ManagedMcpTransportError("arguments");
}

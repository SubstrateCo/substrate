import type { JsonObject, JsonValue } from "../harness-runtime/mcp/tools.ts";
import { builtInInterfaceActions, interfaceCatalog } from "./catalog.ts";
import { z } from "zod";

/** Limits each script run gets on the viewer's device. */
export const interfaceRunLimits = {
  timeoutMs: 10_000,
  maxOutputBytes: 512_000,
  callsPerRun: 50,
  fetchesPerRun: 10,
  fetchBytes: 1_000_000,
  fetchTimeoutMs: 15_000,
} as const;

/** An interface's state, and the params an action receives: JSON objects. */
export const interfaceState = z.record(z.string(), z.json());

/**
 * The input of a `substrate.<tool>` call as JSON carries it. A script that pages writes
 * `{ cursor }` while cursor is still undefined; JSON leaves that property out, so the call is the
 * first page and not an invalid input.
 */
export function interfaceToolInput(
  input: JsonValue | { [key: string]: JsonValue | undefined } | undefined,
) {
  return interfaceState.safeParse(JSON.parse(JSON.stringify(input ?? {})));
}

/** A script's return value: an object whose keys replace the same top-level state keys. */
const scriptResult = z.union([interfaceState, z.null(), z.undefined()]);

export function applyScriptResult(state: JsonObject, result: JsonValue | undefined): JsonObject {
  const parsed = scriptResult.safeParse(result);
  if (!parsed.success)
    throw new Error("A script must return an object of state keys to set, or nothing.");
  return parsed.data ? { ...state, ...parsed.data } : state;
}

/** Whether a host matches an entry in network.hosts. A `*.` entry matches its subdomains only. */
export function hostAllowed(hosts: readonly string[], hostname: string) {
  const host = hostname.toLowerCase();
  return hosts.some((entry) =>
    entry.startsWith("*.")
      ? host.endsWith(entry.slice(1)) && host !== entry.slice(2)
      : host === entry,
  );
}

const fetchOptions = {
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  headers: z.record(z.string().max(200), z.string().max(8000)).default({}),
  body: z.string().max(interfaceRunLimits.fetchBytes).optional(),
};
/** The second argument of `http.fetch(url, init)`. */
export const interfaceFetchInit = z.strictObject(fetchOptions);
export const interfaceFetchRequest = z.strictObject({
  url: z.url({ protocol: /^https$/ }).max(4000),
  ...fetchOptions,
});
export type InterfaceFetchRequest = z.output<typeof interfaceFetchRequest>;

export const interfaceFetchResponse = z.strictObject({
  status: z.number().int(),
  ok: z.boolean(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
});
export type InterfaceFetchResponse = z.output<typeof interfaceFetchResponse>;

const propSchema = z.looseObject({
  type: z.string().optional(),
  enum: z.array(z.json()).optional(),
  anyOf: z.array(z.looseObject({ type: z.string().optional() })).optional(),
});

function propType(field: z.ZodType): string {
  const schema = propSchema.parse(z.toJSONSchema(field, { unrepresentable: "any", io: "input" }));
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.anyOf) return schema.anyOf.map((option) => option.type ?? "value").join(" | ");
  return schema.type ?? "value";
}

/** The component reference agents read when they write a spec. */
export function interfaceCatalogReference() {
  return Object.entries(interfaceCatalog)
    .map(([name, component]) => {
      const fields: Record<string, z.ZodType> = component.props.shape;
      const props = Object.entries(fields)
        .map(([prop, field]) => {
          const optional = field.safeParse(undefined).success ? "?" : "";
          return `${prop}${optional}: ${propType(field)}`;
        })
        .join(", ");
      const extras = [
        component.children ? "children" : "",
        component.events.length ? `events: ${component.events.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("; ");
      return `- ${name}${props ? ` { ${props} }` : ""}${extras ? ` (${extras})` : ""}: ${component.description}`;
    })
    .join("\n");
}

export function builtInActionReference() {
  return Object.entries(builtInInterfaceActions)
    .map(([name, description]) => `- ${name}: ${description}`)
    .join("\n");
}

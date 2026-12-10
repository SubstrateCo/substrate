import type { JsonObject, JsonValue } from "@substrate/contracts/harness-runtime";
import { interfaceTools, isInterfaceTool } from "@substrate/contracts/interfaces/calls";
import { builtInInterfaceActions } from "@substrate/contracts/interfaces/catalog";
import type { InterfaceElement } from "@substrate/contracts/interfaces/definition";
import {
  applyScriptResult,
  interfaceRunLimits,
  interfaceState,
  interfaceToolInput,
} from "@substrate/contracts/interfaces/runtime";
import { executeInterfaceCall } from "@substrate/database/interfaces";

import type { World } from "../world/world.ts";
import { resolveElementProps } from "@json-render/core";
import { Host, Runtime } from "psychoscript";
import sharp from "sharp";
import { z } from "zod";

const binding = z.looseObject({
  action: z.string(),
  params: z.record(z.string(), z.json()).optional(),
});
const bindings = z.union([binding.transform((value) => [value]), z.array(binding)]);
const expression = z.union([
  z.strictObject({ $state: z.string() }),
  z.strictObject({ $bindState: z.string() }),
  z.strictObject({ $item: z.string() }),
  z.strictObject({ $index: z.literal(true) }),
]);

function read(state: JsonValue, pointer: string): JsonValue {
  let value: JsonValue = state;
  for (const part of pointer.split("/").slice(1)) {
    const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(value)) {
      value = value[Number(key)] ?? null;
      continue;
    }
    const fields = interfaceState.safeParse(value);
    if (!fields.success) return null;
    value = fields.data[key] ?? null;
  }
  return value;
}

/** Resolves the dynamic values of a binding's params, as the renderer does before an action. */
function resolve(value: JsonValue, state: JsonObject, item: JsonValue, index: number): JsonValue {
  const dynamic = expression.safeParse(value);
  if (dynamic.success) {
    if ("$state" in dynamic.data) return read(state, dynamic.data.$state);
    if ("$bindState" in dynamic.data) return read(state, dynamic.data.$bindState);
    if ("$item" in dynamic.data)
      return dynamic.data.$item ? read(item, `/${dynamic.data.$item.replace(/^\//, "")}`) : item;
    return index;
  }
  if (Array.isArray(value)) return value.map((entry) => resolve(entry, state, item, index));
  const fields = interfaceState.safeParse(value);
  if (!fields.success) return value;
  return Object.fromEntries(
    Object.entries(fields.data).map(([key, entry]) => [key, resolve(entry, state, item, index)]),
  );
}

function toolInput(input: JsonValue | undefined) {
  const parsed = interfaceToolInput(input);
  if (!parsed.success) throw Host.fail("HostError", "A tool takes one input object.");
  return parsed.data;
}

/**
 * Opens an interface as its owner and runs it with the interpreter and the tool calls of the app:
 * the load script first, then the actions a test presses. It renders nothing.
 */
async function openInterface(world: World, interfaceId: string) {
  const detail = await world.owner.interfaces.get(interfaceId);
  const { spec, scripts } = detail.definition;
  const elements = Object.entries(spec.elements);
  const identity = { userId: world.users.priya.userId, organizationId: world.organizationId };
  let state: JsonObject = structuredClone(spec.state);
  const errors: string[] = [];

  const runtime = Runtime.make({
    limits: {
      timeoutMs: interfaceRunLimits.timeoutMs,
      maxOutputBytes: interfaceRunLimits.maxOutputBytes,
    },
    translate: { functions: "drop", promises: "await" },
    globals: () => ({
      substrate: Host.namespace({
        keys: (path) => (path.length === 0 ? [...interfaceTools] : []),
        resolve: (path) => {
          const tool = path.join(".");
          if (!isInterfaceTool(tool))
            return Host.missing(`substrate.${tool} is not available to interfaces.`, []);
          return Host.fn(
            async ([input]) => {
              const { result } = await executeInterfaceCall(
                world.db,
                identity,
                {
                  organizationId: world.organizationId,
                  interfaceId,
                  version: detail.version,
                  tool,
                  input: toolInput(input),
                },
                {
                  bytes: async (key) => world.files.get(key) ?? null,
                  preview: async (key) => {
                    const bytes = world.files.get(key);
                    if (!bytes) return null;
                    return sharp(bytes)
                      .webp()
                      .toBuffer()
                      .catch(() => null);
                  },
                },
              );
              return interfaceState.parse(result);
            },
            { type: "async" },
          );
        },
      }),
      http: {
        fetch: Host.fn(
          async () => {
            throw Host.fail("HostError", "The evals have no network.");
          },
          { type: "async" },
        ),
      },
    }),
  });

  async function execute(source: string, params: JsonObject = {}) {
    try {
      const result = await runtime.execute(source, {
        runId: crypto.randomUUID(),
        bindings: { state, params },
      });
      if (!result.ok) {
        errors.push(result.error.message);
        return false;
      }
      state = { ...state, ...applyScriptResult({}, z.json().parse(result.value)) };
      return true;
    } catch (failure) {
      errors.push(failure instanceof Error ? failure.message : String(failure));
      return false;
    }
  }

  const load = async () => (scripts.load ? execute(scripts.load) : true);

  /** The state array an element repeats over: its own, or that of the nearest ancestor. */
  function repeated(key: string): string | undefined {
    const own = spec.elements[key]?.repeat?.statePath;
    if (own) return own;
    const parent = elements.find(([, element]) => element.children.includes(key))?.[0];
    return parent ? repeated(parent) : undefined;
  }

  /** Every binding of an element's events to a script action, with the element's key. */
  const bound = elements.flatMap(([key, element]: [string, InterfaceElement]) =>
    [...Object.values(element.on ?? {}), ...Object.values(element.watch ?? {})].flatMap((value) =>
      (bindings.safeParse(value).data ?? []).map((entry) => ({ key, element, ...entry })),
    ),
  );
  const inputFields = (type: InterfaceElement["type"]) =>
    elements.flatMap(([key, element]) =>
      element.type === type
        ? Object.values(element.props).flatMap((prop) => {
            const parsed = expression.safeParse(prop);
            return parsed.success && "$bindState" in parsed.data
              ? [
                  {
                    path: parsed.data.$bindState,
                    label: z.string().safeParse(element.props.label).data ?? key,
                  },
                ]
              : [];
          })
        : [],
    );

  await load();
  return {
    detail,
    errors,
    state: () => state,
    /** The whole state as text, to look for a value wherever the interface keeps it. */
    text: () => JSON.stringify(state),
    load,
    /** The state paths that inputs of a component type write to. */
    inputs: (type: InterfaceElement["type"]) => inputFields(type).map((field) => field.path),
    /** Labels let a workflow enter a date into its date field, not prose into every input. */
    fields: inputFields,
    /** Resolve component props with the renderer's own expression engine, not all hidden state. */
    props: (type: InterfaceElement["type"]) =>
      elements
        .filter(([, element]) => element.type === type)
        .map(([, element]) => resolveElementProps(element.props, { stateModel: state })),
    /** Writes a top-level or nested state value, as an input does. */
    set(pointer: string, value: JsonValue) {
      const parts = pointer.split("/").slice(1);
      const next = structuredClone(state);
      let target: JsonObject = next;
      for (const part of parts.slice(0, -1)) {
        const inner = interfaceState.safeParse(target[part]);
        const child: JsonObject = inner.success ? inner.data : {};
        target[part] = child;
        target = child;
      }
      target[parts.at(-1)!] = value;
      state = next;
    },
    /**
     * Fires the event that runs the script action which calls `tool`: on the first repeated item
     * that `pick` accepts when the element repeats, or once when it does not. False when the
     * interface has no such binding or the script fails.
     */
    async press(tool: string, pick: (item: JsonValue) => boolean = () => true) {
      const target = bound.find((entry) =>
        scripts.actions[entry.action]?.includes(`substrate.${tool}`),
      );
      if (!target) {
        errors.push(`No event runs an action that calls ${tool}.`);
        return false;
      }
      const path = repeated(target.key);
      const items = path ? read(state, path) : null;
      const list = Array.isArray(items) ? items : [];
      const index = list.findIndex(pick);
      if (path && index < 0) {
        errors.push(`No item of ${path} to press ${target.key} on.`);
        return false;
      }
      const params = interfaceState.parse(
        resolve(target.params ?? {}, state, list[index] ?? null, Math.max(index, 0)),
      );
      return execute(scripts.actions[target.action]!, params);
    },
    /** Fires the first event bound to a built-in or script action on a component type. */
    async change(type: InterfaceElement["type"]) {
      const target = bound.find((entry) => entry.element.type === type);
      if (!target) return load();
      if (target.action === "refresh") return load();
      if (target.action in builtInInterfaceActions) return true;
      const params = interfaceState.parse(resolve(target.params ?? {}, state, null, 0));
      return execute(scripts.actions[target.action]!, params);
    },
  };
}
export type OpenInterface = Awaited<ReturnType<typeof openInterface>>;

/** Opens the first interface of the workspace, or nothing when there is none. */
export async function openBuilt(world: World) {
  const made = (await world.owner.interfaces.list()).at(0);
  return made ? openInterface(world, made.entityId) : undefined;
}

/** A check that the scripts of an opened interface ran without an error. */
export const runsClean = (page: OpenInterface | undefined) => ({
  name: "its scripts run without an error",
  pass: !!page && page.errors.length === 0,
  detail: page?.errors.join(" | ").slice(0, 600),
});

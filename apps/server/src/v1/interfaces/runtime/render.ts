import {
  interfaceNode,
  type InterfaceDefinition,
  type InterfaceNode,
} from "@substrate/contracts/interfaces";

import { interfaceRuntimeLimits } from "./bootstrap.mts";
import { plainJson } from "./json";
import { InterfaceRenderError } from "./limits";
import { executeScript } from "./process";
import { Effect, Option, Semaphore } from "effect";

const scriptRuns = Semaphore.makeUnsafe(interfaceRuntimeLimits.concurrentRuns);

/** Inputs must already be fetched under the current viewer's source permissions. */
export async function renderInterface(
  definition: InterfaceDefinition,
  data: Record<string, unknown[]>,
): Promise<InterfaceNode> {
  const hasRoot = definition.root !== undefined;
  const hasScript = definition.script !== undefined;
  if (hasRoot === hasScript) throw new InterfaceRenderError("invalid_input");
  if (hasRoot) {
    try {
      const parsed = interfaceNode.safeParse(
        JSON.parse(
          plainJson(
            definition.root,
            interfaceRuntimeLimits.outputBytes,
            interfaceRuntimeLimits.valueDepth,
          ),
        ),
      );
      if (!parsed.success) throw new InterfaceRenderError("invalid_output");
      return parsed.data;
    } catch {
      throw new InterfaceRenderError("invalid_output");
    }
  }
  if (
    definition.script === undefined ||
    !definition.script.trim() ||
    Buffer.byteLength(definition.script) > interfaceRuntimeLimits.scriptBytes
  )
    throw new InterfaceRenderError("invalid_input");

  const run = Effect.tryPromise({
    try: () => {
      // Include only declared sources; absence of an optional source stays absent. Do not
      // pass the definition, request context or unrelated source results to the runner.
      // SAFETY: a new null-prototype dictionary has no entries; every insertion below is an array.
      const sources = Object.create(null) as Record<string, unknown[]>;
      for (const source of definition.sources) {
        const descriptor = Object.getOwnPropertyDescriptor(data, source.key);
        if (!descriptor) continue;
        if (!("value" in descriptor) || !Array.isArray(descriptor.value))
          throw new InterfaceRenderError("invalid_input");
        sources[source.key] = descriptor.value;
      }
      const input = plainJson(
        { script: definition.script, data: sources },
        interfaceRuntimeLimits.inputBytes,
        interfaceRuntimeLimits.inputDepth,
      );
      return executeScript(input);
    },
    catch: (error) =>
      error instanceof InterfaceRenderError ? error : new InterfaceRenderError("failed"),
  });
  const result = await Effect.runPromise(scriptRuns.withPermitsIfAvailable(1)(run));
  if (Option.isNone(result)) throw new InterfaceRenderError("busy");
  return result.value;
}

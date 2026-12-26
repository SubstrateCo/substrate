import { interfaceRuntimeLimits } from "./bootstrap.mts";
/* oxlint-disable deslop/no-unknown-parameters, deslop/no-runtime-typeof -- This bounded JSON serialization boundary must inspect unparsed data before recursive schemas or JSON.stringify can invoke accessors. */
import { InterfaceRenderError } from "./limits";

/** Reject accessors, host objects and expanding/cyclic graphs before serialization. */
export function plainJson(value: unknown, maxBytes: number, maxDepth: number): string {
  const seen = new WeakSet<object>();
  let count = 0;
  let bytes = 0;
  function visit(item: unknown, depth: number): void {
    if (++count > interfaceRuntimeLimits.inputValues || depth > maxDepth)
      throw new InterfaceRenderError("invalid_input");
    if (typeof item === "string") bytes += Buffer.byteLength(item) + 2;
    else if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new InterfaceRenderError("invalid_input");
      bytes += 24;
    } else if (typeof item === "boolean" || item === null) bytes += 5;
    else if (typeof item === "object") {
      if (seen.has(item)) throw new InterfaceRenderError("invalid_input");
      seen.add(item);
      const array = Array.isArray(item);
      if (array && Object.getPrototypeOf(item) !== Array.prototype)
        throw new InterfaceRenderError("invalid_input");
      if (
        !array &&
        Object.getPrototypeOf(item) !== Object.prototype &&
        Object.getPrototypeOf(item) !== null
      )
        throw new InterfaceRenderError("invalid_input");
      const keys = Object.keys(item);
      if (Reflect.ownKeys(item).length !== keys.length + (array ? 1 : 0))
        throw new InterfaceRenderError("invalid_input");
      if (
        keys.length + count > interfaceRuntimeLimits.inputValues ||
        (array && item.length !== keys.length)
      )
        throw new InterfaceRenderError("invalid_input");
      bytes += 2 + keys.length;
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !("value" in descriptor))
          throw new InterfaceRenderError("invalid_input");
        if (!array) bytes += Buffer.byteLength(key) + 3;
        visit(descriptor.value, depth + 1);
      }
    } else throw new InterfaceRenderError("invalid_input");
    if (bytes > maxBytes) throw new InterfaceRenderError("invalid_input");
  }
  visit(value, 0);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > maxBytes) throw new InterfaceRenderError("invalid_input");
  return json;
}

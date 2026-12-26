/* oxlint-disable deslop/no-runtime-typeof, deslop/no-unknown-parameters -- This standalone process entrypoint owns JSON input/output parsing without importing application modules. */
// This file is an ES module Node entrypoint. Never import it into the API process.
// The only program evaluator is PsychoScript; no program reaches Node's evaluator.
import { confineRunnerProcess, interfaceRuntimeLimits } from "./bootstrap.mts";

confineRunnerProcess();

try {
  // SAFETY: argv[2] is the pinned package entry resolved by the trusted parent, never program input.
  const { Runtime, globalNames } = (await import(
    process.argv[2]!
  )) as typeof import("psychoscript");
  process.permission.drop("fs.read");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > interfaceRuntimeLimits.inputBytes) process.exit(1);
    chunks.push(buffer);
  }
  // SAFETY: the private stdin pipe is written only by renderInterface's bounded plain-JSON serializer.
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
    script: string;
    data: Record<string, unknown[]>;
  };
  if (
    typeof input.script !== "string" ||
    Buffer.byteLength(input.script) > interfaceRuntimeLimits.scriptBytes ||
    typeof input.data !== "object"
  )
    process.exit(1);
  // Keep all guest allocations in V8's bounded heap. Binary buffers, encoders,
  // crypto, timers, logs and module loading are unnecessary for rendering.
  const pure = new Set([
    "undefined",
    "NaN",
    "Infinity",
    "Object",
    "Array",
    "Math",
    "JSON",
    "String",
    "Number",
    "Boolean",
    "RegExp",
    "Map",
    "Set",
    "Promise",
    "Symbol",
    "Iterator",
    "Error",
    "TypeError",
    "RangeError",
    "ReferenceError",
    "SyntaxError",
    "URIError",
    "EvalError",
    "parseInt",
    "parseFloat",
    "isNaN",
    "isFinite",
    "encodeURI",
    "encodeURIComponent",
    "decodeURI",
    "decodeURIComponent",
  ]);
  const globals: Record<string, undefined | typeof input.data> = {};
  for (const name of globalNames) if (!pure.has(name)) globals[name] = undefined;
  globals.data = input.data;
  const runtime = Runtime.make({
    globals: () => globals,
    reuse: false,
    translate: { functions: "mark" },
    limits: {
      timeoutMs: interfaceRuntimeLimits.executionMs,
      maxOutputBytes: interfaceRuntimeLimits.outputBytes,
      maxValueDepth: interfaceRuntimeLimits.valueDepth,
    },
  });
  const result = await runtime.execute(input.script);
  if (!result.ok) process.exit(1);
  const output = JSON.stringify(result.value, (_, value: unknown) => {
    if (typeof value === "symbol" || typeof value === "function" || typeof value === "bigint")
      throw new Error("Non-JSON result");
    return value;
  });
  if (typeof output !== "string" || Buffer.byteLength(output) > interfaceRuntimeLimits.outputBytes)
    process.exit(1);
  process.stdout.write(output);
} catch {
  // Never expose program errors, source snippets, logs, input rows or host paths.
  process.exit(1);
}

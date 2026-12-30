import { interfaceNode, type InterfaceNode } from "@substrate/contracts/interfaces";
import { Effect } from "effect";

import { readBoundedText } from "../../../shared/bounded-stream";
import { interfaceRuntimeLimits } from "./bootstrap.mts";
import { InterfaceRenderError } from "./limits";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function runnerCommand(
  entry = fileURLToPath(new URL("./runner.mts", import.meta.url)),
): string[] {
  const platforms = new Map([
    ["win32-x64", "node-win-x64"],
    ["linux-x64", "node-linux-x64"],
    ["linux-arm64", "node-linux-arm64"],
  ]);
  const platform = platforms.get(`${process.platform}-${process.arch}`);
  if (!platform) throw new InterfaceRenderError("unavailable");
  try {
    const executable = join(
      dirname(fileURLToPath(import.meta.resolve(`${platform}/package.json`))),
      "bin",
      process.platform === "win32" ? "node.exe" : "node",
    );
    const interpreter = import.meta.resolve("psychoscript");
    // Only dependency code and the trusted runner are readable at bootstrap. The runner
    // revokes file reads after import, before accepting any program or data.
    const modules = fileURLToPath(new URL("../../../../../../node_modules/", import.meta.url));
    return [
      executable,
      "--permission",
      `--allow-fs-read=${modules}`,
      `--allow-fs-read=${dirname(entry)}`,
      "--disable-proto=throw",
      "--no-warnings",
      `--max-old-space-size=${interfaceRuntimeLimits.heapMb}`,
      "--max-semi-space-size=4",
      entry,
      interpreter,
    ];
  } catch {
    throw new InterfaceRenderError("unavailable");
  }
}

/** The child gets no inherited environment, shell, credentials, sockets or other descriptors. */
const runner = Effect.acquireRelease(
  Effect.try({
    try: () =>
      Bun.spawn(runnerCommand(), {
        env: {},
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
        cwd: dirname(fileURLToPath(import.meta.url)),
      }),
    catch: () => new InterfaceRenderError("unavailable"),
  }),
  (child) =>
    Effect.promise(async () => {
      try {
        if (child.exitCode === null) child.kill("SIGKILL");
      } finally {
        await child.exited;
      }
    }),
);

export async function executeScript(input: string): Promise<InterfaceNode> {
  if (Buffer.byteLength(input) > interfaceRuntimeLimits.inputBytes)
    throw new InterfaceRenderError("invalid_input");

  const run = Effect.gen(function* () {
    const child = yield* runner;
    const output = yield* Effect.tryPromise({
      async try() {
        await child.stdin.write(input);
        await child.stdin.end();
        const text = await readBoundedText(
          child.stdout,
          interfaceRuntimeLimits.outputBytes,
          () => new InterfaceRenderError("invalid_output"),
        );
        const exit = await child.exited;
        if (exit !== 0) {
          const unavailable = [9, 78, 126, 127].includes(exit);
          throw new InterfaceRenderError(unavailable ? "unavailable" : "failed");
        }
        return text;
      },
      catch: (error) =>
        error instanceof InterfaceRenderError ? error : new InterfaceRenderError("failed"),
    }).pipe(
      Effect.timeoutOrElse({
        duration: interfaceRuntimeLimits.wallMs,
        orElse: () => Effect.fail(new InterfaceRenderError("failed")),
      }),
    );
    return yield* Effect.try({
      try: () => interfaceNode.parse(JSON.parse(output)),
      catch: () => new InterfaceRenderError("invalid_output"),
    });
  });
  return Effect.runPromise(Effect.scoped(run));
}

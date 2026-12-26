import { interfaceNode, type InterfaceNode } from "@substrate/contracts/interfaces";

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
export async function executeScript(input: string): Promise<InterfaceNode> {
  let child: Bun.Subprocess<"pipe", "pipe", "ignore">;
  try {
    child = Bun.spawn(runnerCommand(), {
      env: {},
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
      cwd: dirname(fileURLToPath(import.meta.url)),
    });
  } catch {
    throw new InterfaceRenderError("unavailable");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new InterfaceRenderError("failed"));
      }, interfaceRuntimeLimits.wallMs);
    });
    const receive = async () => {
      await child.stdin.write(input);
      await child.stdin.end();
      const reader = child.stdout.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > interfaceRuntimeLimits.outputBytes)
            throw new InterfaceRenderError("invalid_output");
          chunks.push(chunk.value);
        }
      } finally {
        reader.releaseLock();
      }
      const exit = await child.exited;
      if (exit !== 0) {
        const unavailable = new Set([9, 78, 126, 127]);
        throw new InterfaceRenderError(unavailable.has(exit) ? "unavailable" : "failed");
      }
      const result = interfaceNode.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (!result.success) throw new InterfaceRenderError("invalid_output");
      return result.data;
    };
    return await Promise.race([receive(), expired]);
  } catch (error) {
    if (error instanceof InterfaceRenderError) throw error;
    throw new InterfaceRenderError("failed");
  } finally {
    clearTimeout(timer);
    child.kill("SIGKILL");
    await child.exited;
  }
}

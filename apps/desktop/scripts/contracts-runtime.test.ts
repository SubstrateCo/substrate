import { expect, test } from "bun:test";
import electron from "electron";
import { spawnSync } from "node:child_process";
import { z } from "zod";

function runInElectron(source: string, flags: string[] = []) {
  // Electron's Node entry exports a path, not the declared runtime API namespace.
  const executable = z.string().safeParse(electron);
  if (!executable.success) throw new Error("Electron did not provide an executable path.");
  const result = spawnSync(executable.data, [...flags, "--input-type=module", "-e", source], {
    cwd: new URL("../", import.meta.url),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    timeout: 20_000,
  });
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" });
  return result.stdout;
}

for (const [entry, deferred] of [
  ["harness/worker/harness-process", "@agentclientprotocol/"],
  ["mcp/connection-service", "@modelcontextprotocol/sdk/client/index.js"],
]) {
  test(`loading ${entry} in the daemon loads zero modules from ${deferred}`, () => {
    const loaded = runInElectron(
      `
        import { registerHooks } from "node:module";
        registerHooks({
          resolve(specifier, context, next) {
            if (specifier.startsWith("${deferred}")) console.log(specifier);
            return next(specifier, context);
          }
        });
        await import("../agent-daemon/src/${entry}.ts");
      `,
      ["--experimental-transform-types", "--disable-warning=ExperimentalWarning"],
    );
    expect(loaded).toBe("");
  }, 30_000);
}

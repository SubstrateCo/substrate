import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

test("the Electron shell imports zero host execution modules and exposes no legacy data contracts", async () => {
  const source = fileURLToPath(new URL("../", import.meta.url));
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const forbidden: string[] = [];
  for await (const file of new Bun.Glob("**/*.ts").scan({ cwd: source, absolute: true })) {
    if (file.endsWith(".test.ts")) continue;
    for (const entry of transpiler.scanImports(await readFile(file, "utf8"))) {
      if (
        [
          "@substrate/agent-host",
          "@substrate/harness-runtime",
          "@substrate/client-storage/agent-work",
          "@substrate/contracts/agent-work/ipc",
          "@substrate/contracts/harness/ipc",
        ].includes(entry.path)
      )
        forbidden.push(`${file}: ${entry.path}`);
    }
  }
  expect(forbidden).toEqual([]);
});

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

test("the daemon has no Electron or desktop implementation imports", async () => {
  const source = fileURLToPath(new URL("./", import.meta.url));
  const desktop = fileURLToPath(new URL("../../desktop/", import.meta.url));
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const forbidden: string[] = [];
  for await (const file of new Bun.Glob("**/*.ts").scan({ cwd: source, absolute: true })) {
    for (const entry of transpiler.scanImports(await readFile(file, "utf8"))) {
      const electron = entry.path === "electron" || entry.path.startsWith("electron/");
      const desktopImport =
        entry.path.startsWith(".") && resolve(dirname(file), entry.path).startsWith(desktop);
      if (electron || desktopImport) forbidden.push(`${file}: ${entry.path}`);
    }
  }
  expect(forbidden).toEqual([]);
});

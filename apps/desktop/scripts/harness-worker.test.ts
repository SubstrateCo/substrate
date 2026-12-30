import { bundleHarnessWorker } from "./harness-worker.ts";
import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
afterAll(() => Promise.all(directories.map((path) => rm(path, { recursive: true, force: true }))));

test("the packaged worker stays under 3 MiB and imports only Node built-ins", async () => {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const outdir = await mkdtemp(join(temporary, "desktop-worker-"));
  directories.push(outdir);
  await bundleHarnessWorker(outdir);
  const source = await readFile(join(outdir, "harness-worker-entry.mjs"));
  const imports = new Bun.Transpiler({ loader: "js" }).scanImports(source);
  expect(imports.filter(({ path }) => !isBuiltin(path))).toEqual([]);
  expect(source.byteLength).toBeLessThan(3 * 1024 * 1024);
}, 60_000);

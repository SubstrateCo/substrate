import { bundleHarnessWorker } from "./harness-worker.ts";
import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
afterAll(() => Promise.all(directories.map((path) => rm(path, { recursive: true, force: true }))));

test("the worker bundle imports only Node built-ins, so it loads with just the launch packages", async () => {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const outdir = await mkdtemp(join(temporary, "desktop-worker-"));
  directories.push(outdir);
  await bundleHarnessWorker(outdir);
  const source = await readFile(join(outdir, "harness-worker-entry.mjs"), "utf8");
  const specifiers = [
    ...source.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s*["']([^"']+)["']/gm),
    ...source.matchAll(/^\s*import\s*["']([^"']+)["']/gm),
    ...source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
  ].map((match) => match[1]!);
  const builtins = new Set(builtinModules);
  expect(
    [...new Set(specifiers)].filter(
      (specifier) => !specifier.startsWith("node:") && !builtins.has(specifier),
    ),
  ).toEqual([]);
}, 60_000);

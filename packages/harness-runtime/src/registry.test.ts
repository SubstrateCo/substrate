import {
  prefixFileMinAgeMs,
  prefixFilePath,
  prunePrefixFiles,
} from "./agent-folder/prefix-files.ts";
import { runLifecycle } from "./native.ts";
import { prepareHarnessEnvironment } from "./registry.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

let root: string;
beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  root = await mkdtemp(join(tmpdir(), "opencode", "registry-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

test("a reused old prefix file survives a prune while its session opens", async () => {
  const prefix = "# Managed policy\n";
  const file = join(root, prefixFilePath(prefix));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, prefix);
  const old = (Date.now() - 2 * prefixFileMinAgeMs) / 1000;
  await utimes(file, old, old);
  await runLifecycle(prepareHarnessEnvironment("opencode", root, prefix));
  expect(await runLifecycle(prunePrefixFiles(root, new Set(), Date.now()))).toBe(0);
  expect(await readFile(file, "utf8")).toBe(prefix);
});

test("opening restores a prefix file that was removed between sessions", async () => {
  const prefix = "# Managed policy\n";
  const file = join(root, prefixFilePath(prefix));
  await runLifecycle(prepareHarnessEnvironment("opencode", root, prefix));
  await unlink(file);
  await runLifecycle(prepareHarnessEnvironment("opencode", root, prefix));
  expect(await readFile(file, "utf8")).toBe(prefix);
});

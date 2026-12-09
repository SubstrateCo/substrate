import {
  prefixFileMinAgeMs,
  prefixFilePath,
  prunePrefixFiles,
} from "./agent-folder/prefix-files.ts";
import { prepareHarnessEnvironment } from "./registry.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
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
  await prepareHarnessEnvironment("opencode", root, prefix);
  // Another session of this folder closes before the opening one is in the host's open set.
  expect(await prunePrefixFiles(root, new Set(), Date.now())).toBe(0);
  expect(await readFile(file, "utf8")).toBe(prefix);
});

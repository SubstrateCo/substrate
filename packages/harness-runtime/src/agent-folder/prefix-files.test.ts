import { runLifecycle } from "../native.ts";
import {
  agentFolders,
  prefixFileMinAgeMs,
  prefixFilePath,
  prunePrefixFiles,
} from "./prefix-files.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string;
beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  root = await mkdtemp(join(tmpdir(), "opencode", "prefix-files-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function prefixFile(folder: string, name: string, ageMs: number, now: number) {
  const directory = join(folder, ".substrate", "prefixes");
  await mkdir(directory, { recursive: true });
  const file = join(directory, name);
  await writeFile(file, "prefix");
  const at = (now - ageMs) / 1000;
  await utimes(file, at, at);
}

test("only day-old prefix files that no open session uses are deleted", async () => {
  const now = Date.now();
  const folder = join(root, "orgs", "org", "agent");
  const used = prefixFilePath("in use");
  const name = (prefix: string) => prefixFilePath(prefix).split("/").at(-1)!;
  await prefixFile(folder, name("in use"), 2 * prefixFileMinAgeMs, now);
  await prefixFile(folder, name("old"), 2 * prefixFileMinAgeMs, now);
  await prefixFile(folder, name("fresh"), prefixFileMinAgeMs - 60_000, now);
  await prefixFile(
    folder,
    `${name("old")}.${crypto.randomUUID()}.tmp`,
    2 * prefixFileMinAgeMs,
    now,
  );
  const unrelated = ["notes.md", "draft.tmp", `${name("old")}.1234.tmp`];
  for (const file of unrelated) await prefixFile(folder, file, 2 * prefixFileMinAgeMs, now);
  expect(await runLifecycle(prunePrefixFiles(folder, new Set([used]), now))).toBe(2);
  expect((await readdir(join(folder, ".substrate", "prefixes"))).sort()).toEqual(
    [name("in use"), name("fresh"), ...unrelated].sort(),
  );
  expect(await runLifecycle(prunePrefixFiles(join(root, "missing"), new Set(), now))).toBe(0);
});

for (const redirected of [".substrate", "prefixes"]) {
  test(`cleanup does not follow a redirected ${redirected} directory`, async () => {
    const now = Date.now();
    const outside = join(root, "outside");
    const folder = join(root, "agent");
    const name = prefixFilePath("outside").split("/").at(-1)!;
    await prefixFile(outside, name, 2 * prefixFileMinAgeMs, now);
    const parent = redirected === ".substrate" ? folder : join(folder, ".substrate");
    await mkdir(parent, { recursive: true });
    const target = join(outside, ".substrate", ...(redirected === "prefixes" ? ["prefixes"] : []));
    await symlink(target, join(parent, redirected), "junction");
    expect(await runLifecycle(prunePrefixFiles(folder, new Set(), now))).toBe(0);
    expect(await readdir(join(outside, ".substrate", "prefixes"))).toEqual([name]);
  });
}

test("agent and keeper folders are found under every organization", async () => {
  for (const path of [
    "orgs/a/agent-1",
    "orgs/a/_memory/agent-1",
    "orgs/b/agent-2",
    "orgs/a/_agents/acme--helper",
  ])
    await mkdir(join(root, path), { recursive: true });
  expect((await runLifecycle(agentFolders(root))).sort()).toEqual(
    [
      join(root, "orgs", "a", "agent-1"),
      join(root, "orgs", "a", "_memory", "agent-1"),
      join(root, "orgs", "b", "agent-2"),
      join(root, "orgs", "a", "_agents", "acme--helper"),
    ].sort(),
  );
});

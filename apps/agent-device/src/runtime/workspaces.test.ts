import { temporaryDirectory } from "../test-support.ts";
import { workspacePath } from "./workspaces.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, realpath, symlink } from "node:fs/promises";
import { join } from "node:path";

test("workspace saves reject device data, account subdirectories, ancestors and symlink aliases", async () => {
  const directory = await temporaryDirectory();
  const data = join(directory.path, "device");
  const account = join(data, "accounts", "owner");
  const safe = join(directory.path, "project");
  await mkdir(account, { recursive: true });
  await mkdir(safe);
  const alias = join(directory.path, "alias");
  await symlink(account, alias, "junction");
  try {
    for (const path of [data, account, directory.path, alias])
      await rejects(workspacePath(path, undefined, data), /overlap/);
    expect(await workspacePath(safe, undefined, data)).toBe(await realpath(safe));
  } finally {
    await directory.close();
  }
});

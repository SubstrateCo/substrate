import { readSessionFile } from "./files.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let directory: string;
let folder: string;
beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  directory = await mkdtemp(join(tmpdir(), "opencode", "substrate-upload-"));
  folder = join(directory, "agent");
  await mkdir(folder);
});
afterEach(async () => rm(directory, { recursive: true, force: true }));

test("uploads read exact bytes and reject empty, oversized and outside files", async () => {
  await writeFile(join(folder, "report.txt"), "report");
  await writeFile(join(folder, "empty.txt"), "");
  await writeFile(join(directory, "secret.txt"), "secret");
  expect(await readSessionFile(folder, "report.txt", 6)).toEqual({
    filename: "report.txt",
    bytes: Buffer.from("report"),
  });
  await rejects(readSessionFile(folder, "report.txt", 5));
  await rejects(readSessionFile(folder, "empty.txt", 6));
  await rejects(readSessionFile(folder, "../secret.txt", 6));
  await rejects(readSessionFile(folder, folder, 6));
});

test("an upload cannot traverse a junction into another folder", async () => {
  await writeFile(join(directory, "secret.txt"), "secret");
  await symlink(
    directory,
    join(folder, "linked"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await rejects(readSessionFile(folder, "linked/secret.txt", 6));
});

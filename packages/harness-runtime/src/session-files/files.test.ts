import { runLifecycle } from "../native.ts";
import { readSessionFile, saveDownload } from "./files.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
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
  expect(await readSessionFile([folder], "report.txt", 6)).toEqual({
    filename: "report.txt",
    bytes: Buffer.from("report"),
  });
  const folders = [await realpath(folder)];
  await rejects(readSessionFile([folder], "report.txt", 5), { reason: "too-large", folders });
  await rejects(readSessionFile([folder], "empty.txt", 6), { reason: "empty", folders });
  await rejects(readSessionFile([folder], "../secret.txt", 6), {
    reason: "outside-folders",
    folders,
  });
  await rejects(readSessionFile([folder], join(directory, "secret.txt"), 6), {
    reason: "outside-folders",
    folders,
  });
  await rejects(readSessionFile([folder], folder, 6), { reason: "not-a-file", folders });
  await rejects(readSessionFile([folder], "missing.txt", 6), { reason: "not-found", folders });
});

test("an upload cannot traverse a junction into another folder", async () => {
  await writeFile(join(directory, "secret.txt"), "secret");
  await symlink(
    directory,
    join(folder, "linked"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await rejects(readSessionFile([folder], "linked/secret.txt", 6), { reason: "symlink" });
});

test("a long download name never ends in a dot or space after it is shortened", async () => {
  // Windows drops a trailing dot or space, so such a name points at another file there.
  const filename = `${"a".repeat(119)}. b.pdf`;
  const saved = await runLifecycle(
    saveDownload(
      folder,
      "turn-1",
      { id: "download-1", filename, base64: Buffer.from("pdf").toString("base64") },
      {},
    ),
  );
  expect(saved.path).toBe(`.substrate/files/turn-1/download-1-${"a".repeat(119)}`);
  expect(await readFile(join(folder, saved.path), "utf8")).toBe("pdf");
});

test("a session with a working folder uploads from it and from its own folder", async () => {
  const project = join(directory, "project");
  await mkdir(join(project, "out"), { recursive: true });
  await writeFile(join(project, "out", "clip.mp4"), "video");
  await writeFile(join(folder, "saved.txt"), "saved");
  await writeFile(join(directory, "secret.txt"), "secret");
  const folders = [project, folder];
  expect(await readSessionFile(folders, "out/clip.mp4", 5)).toEqual({
    filename: "clip.mp4",
    bytes: Buffer.from("video"),
  });
  expect((await readSessionFile(folders, join(project, "out", "clip.mp4"), 5)).filename).toBe(
    "clip.mp4",
  );
  expect((await readSessionFile(folders, "saved.txt", 5)).filename).toBe("saved.txt");
  expect((await readSessionFile(folders, join(folder, "saved.txt"), 5)).filename).toBe("saved.txt");
  const canonical = [await realpath(project), await realpath(folder)];
  await rejects(readSessionFile(folders, join(directory, "secret.txt"), 6), {
    reason: "outside-folders",
    folders: canonical,
  });
});

test("relative reads prefer the working folder when both folders contain the path", async () => {
  const project = join(directory, "project");
  await mkdir(project);
  await writeFile(join(project, "result.txt"), "workspace");
  await writeFile(join(folder, "result.txt"), "managed");
  expect(await readSessionFile([project, folder], "result.txt", 20)).toEqual({
    filename: "result.txt",
    bytes: Buffer.from("workspace"),
  });
});

test("a file's refusal takes priority over a miss in another session folder", async () => {
  const project = join(directory, "project");
  await mkdir(project);
  await writeFile(join(folder, "empty.txt"), "");
  for (const folders of [
    [project, folder],
    [folder, project],
  ]) {
    await rejects(readSessionFile(folders, "empty.txt", 10), { reason: "empty" });
    await rejects(readSessionFile(folders, join(folder, "empty.txt"), 10), { reason: "empty" });
  }
});

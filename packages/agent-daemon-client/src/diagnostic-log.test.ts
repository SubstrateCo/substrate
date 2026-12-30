import { createDiagnosticLog } from "./diagnostic-log.ts";
import { afterEach, expect, test, vi } from "bun:test";
import * as fs from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
afterEach(() =>
  Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))),
);

async function logPath() {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const directory = await mkdtemp(join(temporary, "desktop-timing-"));
  directories.push(directory);
  return join(directory, "timing.log");
}

const entries = async (path: string) =>
  (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

test("each event appends one timestamped JSON line in order", async () => {
  const path = await logPath();
  let now = Date.parse("2026-11-29T19:12:07.000Z");
  const record = createDiagnosticLog(path, () => now);
  record("shutdown-started", { reason: "update" });
  now += 1_250;
  record("shutdown-finished", { ms: 1_250, timedOut: false });
  expect(await entries(path)).toEqual([
    { at: "2026-11-29T19:12:07.000Z", event: "shutdown-started", reason: "update" },
    { at: "2026-11-29T19:12:08.250Z", event: "shutdown-finished", ms: 1_250, timedOut: false },
  ]);
});

test("a returning desktop appends startup timings without synchronous directory creation", async () => {
  const path = await logPath();
  await writeFile(path, "");
  const mkdir = vi.spyOn(fs, "mkdirSync");
  try {
    const record = createDiagnosticLog(path);
    const events = ["launch", "window-ready", "page-loaded"];
    for (const event of events) record(event);
    expect((await entries(path)).map((line) => line.event)).toEqual(events);
    expect(mkdir).not.toHaveBeenCalled();
  } finally {
    mkdir.mockRestore();
  }
});

test("the first launch creates the log folder", async () => {
  const path = join(await logPath(), "..", "new-profile", "timing.log");
  createDiagnosticLog(path)("launch", { version: "0.1.14" });
  expect(await entries(path)).toEqual([expect.objectContaining({ event: "launch" })]);
});

test("a full log keeps its newest entries", async () => {
  const path = await logPath();
  await writeFile(
    path,
    `${JSON.stringify({ event: "old", pad: "x".repeat(200) })}\n`.repeat(2_000),
  );
  createDiagnosticLog(path)("launch", { version: "0.1.14" });
  const kept = await entries(path);
  expect(kept.length).toBeLessThan(2_000);
  expect(kept.at(-1)).toMatchObject({ event: "launch", version: "0.1.14" });
});

test("a log that cannot be written never throws into the app", async () => {
  const path = await logPath();
  await mkdir(path);
  expect(() => createDiagnosticLog(path)("launch")).not.toThrow();
});

import {
  binaryVersion,
  findCommands,
  launch,
  overrideEnvironment,
  stopProcess,
  windowsCommandExtensions,
} from "./process.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "find-commands-")));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function files(folder: string, names: string[]) {
  const directory = join(root, folder);
  await mkdir(directory, { recursive: true });
  for (const name of names) await writeFile(join(directory, name), "");
  return directory;
}

const posixOnly = test.skipIf(process.platform === "win32");
const windowsOnly = test.skipIf(process.platform !== "win32");

test("an already cancelled version check rejects with its cancellation reason", async () => {
  const reason = new Error("Version check cancelled");
  await rejects(
    binaryVersion(process.execPath, AbortSignal.abort(reason)),
    (error) => error === reason,
  );
});

test("cancellation of an in-flight version check retains the cancellation reason", async () => {
  const controller = new AbortController();
  const pending = binaryVersion(process.execPath, controller.signal);
  const reason = new Error("Version check cancelled");
  controller.abort(reason);
  await rejects(pending, (error) => error === reason);
});

/** A child that runs script, once it has printed that it is ready. */
async function started(script: string) {
  const child = launch(process.execPath, ["-e", `${script}; console.log("ready")`], root);
  child.stderr.resume();
  await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
  return child;
}

posixOnly(
  "a child that ignores SIGTERM is killed with SIGKILL before stopProcess resolves",
  async () => {
    const child = await started("process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)");
    try {
      await stopProcess(child, 200);
      expect(child.signalCode).toBe("SIGKILL");
    } finally {
      child.kill("SIGKILL");
    }
  },
  10_000,
);

posixOnly(
  "a child that exits on SIGTERM ends stopProcess without waiting for the grace",
  async () => {
    const child = await started("setInterval(() => {}, 1000)");
    try {
      // The test times out long before this grace, so passing proves stopProcess did not wait for it.
      await stopProcess(child, 60_000);
      expect(child.signalCode).toBe("SIGTERM");
    } finally {
      child.kill("SIGKILL");
    }
  },
  10_000,
);

windowsOnly(
  "when taskkill fails, the direct child is still ended before stopProcess resolves",
  async () => {
    const child = await started("setInterval(() => {}, 1000)");
    // Windows process ids are multiples of 4, so taskkill cannot find an odd id and fails.
    Object.defineProperty(child, "pid", { value: 4_000_001 });
    try {
      await stopProcess(child, 5_000);
      expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    } finally {
      child.kill();
    }
  },
  15_000,
);

test("PATHEXT extensions are normalized and .ps1 is tried last", () => {
  expect(windowsCommandExtensions(".COM;EXE;;.Cmd")).toEqual([".com", ".exe", ".cmd", ".ps1"]);
  expect(windowsCommandExtensions(undefined)).toEqual([".com", ".exe", ".bat", ".cmd", ".ps1"]);
});

test("Windows lookup follows PATH order, then PATHEXT order, and ignores files without an extension", async () => {
  const npm = await files("npm", ["claude", "claude.cmd", "claude.ps1"]);
  const native = await files("native", ["claude.exe"]);
  expect(
    await findCommands("claude", `${npm};"${native}"`, { platform: "win32", pathext: ".EXE;.CMD" }),
  ).toEqual([join(npm, "claude.cmd"), join(npm, "claude.ps1"), join(native, "claude.exe")]);
});

test("Windows variable overrides replace every case variant of the name", () => {
  expect(
    overrideEnvironment({ Path: "C:\\old", TEMP: "C:\\tmp" }, { PATH: "C:\\new" }, "win32"),
  ).toEqual({ TEMP: "C:\\tmp", PATH: "C:\\new" });
  expect(overrideEnvironment({ Path: "/old" }, { PATH: "/new" }, "linux")).toEqual({
    Path: "/old",
    PATH: "/new",
  });
});

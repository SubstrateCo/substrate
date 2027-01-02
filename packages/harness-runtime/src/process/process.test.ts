import { runLifecycle } from "../native.ts";
import {
  binaryVersion,
  findCommands,
  launch,
  overrideEnvironment,
  stopProcess,
  windowsCommandExtensions,
  type NativeProcess,
} from "./process.ts";
import { processWithPipes } from "./test-support.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Cause, Effect, Exit } from "effect";
import { throws } from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import * as timers from "node:timers/promises";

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

posixOnly.each(["running", "exited"])(
  "owned process shutdown kills a resistant descendant when its parent is %s",
  async (state) => {
    const child = launch(
      process.execPath,
      [
        "-e",
        `
          const { spawn } = require("node:child_process");
          spawn(process.execPath, ["-e", \`
            process.on("SIGTERM", () => {});
            setTimeout(() => process.exit(), 15000);
            console.log(process.pid);
          \`], { stdio: ["ignore", "inherit", "inherit"] });
          process.stdin.once("data", () => process.exit());
          setTimeout(() => process.exit(), 15000);
        `,
      ],
      root,
      undefined,
      { ownedProcessGroup: true },
    );
    let workerPid: number | undefined;
    let sibling: NativeProcess | undefined;
    try {
      child.stderr.resume();
      workerPid = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("descendant did not start")), 5000);
        child.stdout.once("data", (chunk: Buffer) => {
          clearTimeout(timer);
          resolve(Number(chunk.toString().trim()));
        });
      });
      expect(workerPid).toBeGreaterThan(0);
      sibling = await started("setInterval(() => {}, 1000)");
      if (state === "exited") {
        const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
        child.stdin.write("exit");
        await exited;
      }
      await Effect.runPromise(stopProcess(child, 100));
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          process.kill(workerPid, 0);
        } catch {
          break;
        }
        await timers.setTimeout(10);
      }
      throws(() => process.kill(workerPid!, 0), { code: "ESRCH" });
      expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
      expect(sibling.exitCode).toBeNull();
      expect(sibling.signalCode).toBeNull();
      expect(child.listenerCount("exit")).toBe(0);
    } finally {
      // Kill only fixture PIDs, even if the regression assertion fails.
      if (workerPid) {
        try {
          process.kill(workerPid, "SIGKILL");
        } catch {
          // Already stopped.
        }
      }
      child.kill("SIGKILL");
      sibling?.kill("SIGKILL");
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }
  },
  10_000,
);

test("a shutdown deadline releases its exit listener even when the child never exits", async () => {
  const child = Object.assign(processWithPipes(), {
    pid: 4_000_001,
    exitCode: null,
    signalCode: null,
    kill: () => true,
  });
  try {
    // SAFETY: the fake supplies the streams, termination state and events used by stopProcess.
    await Effect.runPromise(stopProcess(child as NativeProcess, 0));
    expect(child.listenerCount("exit")).toBe(0);
  } finally {
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  }
});

test("cancellation of an in-flight version check ends its child", async () => {
  const controller = new AbortController();
  const child = await started("setInterval(() => {}, 1000)");
  const launched = Promise.withResolvers<void>();
  try {
    const pending = Effect.runPromiseExit(
      binaryVersion(process.execPath, {
        launch: () => {
          launched.resolve();
          return child;
        },
      }),
      { signal: controller.signal },
    );
    await launched.promise;
    controller.abort(new Error("Version check cancelled"));
    const exit = await pending;
    expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    expect(child.listenerCount("error")).toBe(0);
    expect(child.listenerCount("close")).toBe(0);
    expect(child.stdout.listenerCount("data")).toBe(0);
  } finally {
    child.kill("SIGKILL");
  }
});

test("a version timeout ends the child and releases listeners before reporting the timeout", async () => {
  const child = await started("setInterval(() => {}, 1000)");
  try {
    const exit = await Effect.runPromiseExit(
      binaryVersion(process.execPath, {
        launch: () => child,
        timeoutMs: 10,
      }),
    );
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
      code: "process-timeout",
    });
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    expect(child.listenerCount("error")).toBe(0);
    expect(child.listenerCount("close")).toBe(0);
    expect(child.listenerCount("exit")).toBe(0);
    expect(child.stdout.listenerCount("data")).toBe(0);
  } finally {
    child.kill("SIGKILL");
  }
});

test("version inspection returns trimmed output and releases listeners on success", async () => {
  let child: NativeProcess | undefined;
  const version = await Effect.runPromise(
    binaryVersion(process.execPath, {
      launch: () => {
        child = launch(process.execPath, ["-e", "console.log('  1.2.3  ')"], root);
        return child;
      },
    }),
  );
  expect(version).toBe("1.2.3");
  expect(child!.listenerCount("error")).toBe(0);
  expect(child!.listenerCount("close")).toBe(0);
  expect(child!.stdout.listenerCount("data")).toBe(0);
});

test("version inspection reports a failed launch without retaining listeners", async () => {
  let child: NativeProcess | undefined;
  const exit = await Effect.runPromiseExit(
    binaryVersion(join(root, "missing.exe"), {
      launch: (...args) => {
        child = launch(...args);
        return child;
      },
    }),
  );
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
    code: "process-spawn",
  });
  expect(child!.listenerCount("error")).toBe(0);
  expect(child!.listenerCount("close")).toBe(0);
  expect(child!.stdout.listenerCount("data")).toBe(0);
});

test("version inspection keeps a nonzero exit distinct from timeout and spawn failure", async () => {
  const exit = await Effect.runPromiseExit(
    binaryVersion(process.execPath, {
      launch: () => launch(process.execPath, ["-e", "process.exit(3)"], root),
    }),
  );
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
    code: "process-exit",
    message: "Native harness exited with code 3.",
  });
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
      await Effect.runPromise(stopProcess(child, 200));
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
      await Effect.runPromise(stopProcess(child, 60_000));
      expect(child.signalCode).toBe("SIGTERM");
    } finally {
      child.kill("SIGKILL");
    }
  },
  10_000,
);

windowsOnly(
  "Windows shutdown ends the spawned process subtree",
  async () => {
    const child = launch(
      process.execPath,
      [
        "-e",
        `
      const { spawn } = require("node:child_process");
      const worker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      console.log(worker.pid);
      setInterval(() => {}, 1000);
    `,
      ],
      root,
    );
    child.stderr.resume();
    let workerPid: number | undefined;
    try {
      workerPid = await new Promise<number>((resolve) =>
        child.stdout.once("data", (chunk: Buffer) => resolve(Number(chunk.toString().trim()))),
      );
      expect(workerPid).toBeGreaterThan(0);
      process.kill(workerPid, 0);
      await Effect.runPromise(stopProcess(child));
      expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
      throws(() => process.kill(workerPid!, 0), { code: "ESRCH" });
    } finally {
      child.kill();
      if (workerPid) {
        try {
          process.kill(workerPid, "SIGKILL");
        } catch {
          // The subtree has already exited.
        }
      }
    }
  },
  15_000,
);

windowsOnly(
  "when taskkill fails, the direct child is still ended before stopProcess resolves",
  async () => {
    const child = await started("setInterval(() => {}, 1000)");
    // Windows process ids are multiples of 4, so taskkill cannot find an odd id and fails.
    Object.defineProperty(child, "pid", { value: 4_000_001 });
    try {
      await Effect.runPromise(stopProcess(child, 5_000));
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
    await runLifecycle(
      findCommands("claude", `${npm};"${native}"`, { platform: "win32", pathext: ".EXE;.CMD" }),
    ),
  ).toEqual([join(npm, "claude.cmd"), join(npm, "claude.ps1"), join(native, "claude.exe")]);
});

test.each(["win32", "linux"] as const)(
  "%s lookup skips a directory named like the CLI before a valid file",
  async (platform) => {
    const name = platform === "win32" ? "claude.exe" : "claude";
    const first = await files("first", []);
    await mkdir(join(first, name));
    const second = await files("second", [name]);
    await chmod(join(second, name), 0o755);
    expect(
      await runLifecycle(
        findCommands("claude", [first, second].join(platform === "win32" ? ";" : delimiter), {
          platform,
          pathext: ".EXE",
        }),
      ),
    ).toEqual([join(second, name)]);
  },
);

posixOnly("POSIX lookup skips a non-executable file before a valid CLI", async () => {
  const first = await files("first", ["claude"]);
  await chmod(join(first, "claude"), 0o644);
  const second = await files("second", ["claude"]);
  await chmod(join(second, "claude"), 0o755);
  expect(await runLifecycle(findCommands("claude", [first, second].join(delimiter)))).toEqual([
    join(second, "claude"),
  ]);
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

import type { HarnessInstallState, HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AgentDetection } from "../acp/detect/detect.ts";
import { runLifecycle } from "../native.ts";
import { launch, stopProcess } from "../process/process.ts";
import { createInstalls } from "./jobs.ts";
import { detected, missing } from "./test-support.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";
import { tmpdir } from "node:os";

const waitForever = "setInterval(() => {}, 1000);";

/**
 * Jobs whose update command is replaced by a short script in this runtime. The fixture records
 * the command the job chose and runs the script instead.
 */
function fixture(options: {
  detections: AgentDetection[];
  script?: string;
  busy?: boolean;
  detecting?: Promise<void>;
  timeoutMs?: number;
  latest?: string;
  stop?: typeof stopProcess;
  spawnError?: boolean;
}) {
  const detections = [...options.detections];
  const changes: HarnessInstallState[] = [];
  const launches: { command: string; args: string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
  let resets = 0;
  const installs = createInstalls({
    onJobChange: (state) => changes.push(state),
    cwd: tmpdir(),
    searchPath: () => Effect.succeed("C:\\search"),
    resetSearchPath: () => {
      resets++;
    },
    inspect: (_harness: HarnessKind) =>
      Effect.promise(async () => {
        await options.detecting;
        return detections.length > 1 ? detections.shift()! : detections[0]!;
      }),
    isBusy: () => options.busy ?? false,
    latest: () => Effect.succeed(options.latest),
    timeoutMs: options.timeoutMs,
    stop: options.stop,
    launch: (command, args, cwd, env) => {
      launches.push({ command, args, env });
      if (options.spawnError) throw new Error("Cannot spawn");
      return launch(process.execPath, ["-e", options.script ?? "process.exit(0)"], cwd);
    },
  });
  async function settled(jobId: string) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const state = installs.read({ jobId, cursor: 0 });
      if (state.status !== "running") return state;
      await Bun.sleep(25);
    }
    throw new Error("The job did not finish.");
  }
  return { installs, launches, settled, changes, resets: () => resets };
}

test("an update runs the CLI's own command on the search PATH and succeeds once the new CLI is detected", async () => {
  const f = fixture({
    detections: [detected("opencode", "2.4.3"), detected("opencode", "2.4.4")],
    script: String.raw`process.stdout.write("\x1b[32mUpdated\x1b[0m\n")`,
  });
  const started = await runLifecycle(f.installs.start({ harness: "opencode", action: "update" }));
  expect(f.launches).toEqual([
    { command: "C:\\bin\\opencode.exe", args: ["upgrade"], env: { PATH: "C:\\search" } },
  ]);
  const state = await f.settled(started.jobId);
  expect(state).toMatchObject({ status: "succeeded", version: "2.4.4" });
  expect(state.output).toBe("> opencode upgrade\nUpdated\n");
  expect(f.resets()).toBe(1);
});

test("an update that exits 0 but leaves no usable CLI fails with the reason", async () => {
  const f = fixture({ detections: [detected("codex", "0.170.0"), missing("codex")] });
  const started = await runLifecycle(f.installs.start({ harness: "codex", action: "update" }));
  expect(f.launches[0]!.env).toEqual({ PATH: "C:\\search", CODEX_NON_INTERACTIVE: "1" });
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error:
      "The update command finished, but Substrate still cannot use it: codex is not on PATH. If the CLI is installed, restart Substrate.",
  });
});

test("a command that exits with an error fails the job", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], script: "process.exit(3)" });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error: "The update command exited with code 3.",
  });
});

test("cancelling stops the command and ends the job cancelled", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], script: waitForever });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  await runLifecycle(f.installs.cancel({ jobId: started.jobId }));
  expect((await f.settled(started.jobId)).status).toBe("cancelled");
  expect(f.installs.running("claude")).toBe(false);
  expect(f.changes.map((state) => state.status)).toEqual(["running", "cancelled"]);
});

test("a second start while the harness updates returns the running job", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], script: waitForever });
  const [first, second] = await Promise.all([
    runLifecycle(f.installs.start({ harness: "claude", action: "update" })),
    runLifecycle(f.installs.start({ harness: "claude", action: "update" })),
  ]);
  expect(second.jobId).toBe(first.jobId);
  expect(f.launches).toHaveLength(1);
  expect(f.installs.running("claude")).toBe(true);
  await runLifecycle(f.installs.dispose());
});

test("an update still detecting when the host is disposed never starts its command", async () => {
  const detecting = Promise.withResolvers<void>();
  const f = fixture({ detections: [detected("claude", "2.1.300")], detecting: detecting.promise });
  const started = runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  const disposed = runLifecycle(f.installs.dispose());
  detecting.resolve();
  await disposed;
  await rejects(started, { code: "disposed" });
  expect(f.launches).toEqual([]);
  expect(f.installs.running("claude")).toBe(false);
});

test("nothing runs while sessions of the harness are open", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], busy: true });
  await rejects(runLifecycle(f.installs.start({ harness: "claude", action: "update" })), {
    code: "harness-busy",
  });
  expect(f.launches).toEqual([]);
});

test("a missing CLI is never installed: the owner installs it from the vendor's guide", async () => {
  const f = fixture({ detections: [missing("claude")] });
  await rejects(runLifecycle(f.installs.start({ harness: "claude", action: "update" })), {
    code: "unsupported-capability",
  });
  expect(f.launches).toEqual([]);
});

test("exit 0 with the old version does not claim that the harness updated", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")] });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    version: "2.1.300",
    error:
      "The update command finished, but Substrate still detects claude 2.1.300. Check the output and which installation is on PATH.",
  });
});

test("an update that advances but misses the known target does not claim success", async () => {
  const f = fixture({
    detections: [detected("claude", "2.1.300"), detected("claude", "2.1.310")],
    latest: "2.1.336",
  });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    version: "2.1.310",
    error:
      "The update command finished, but Substrate detects claude 2.1.310 instead of 2.1.336 or newer.",
  });
});

test("an already current harness may finish successfully without changing version", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.336")], latest: "2.1.336" });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({ status: "succeeded", version: "2.1.336" });
});

test.each(["3.2.0", "3.1.0", "2.9.0", "3.3.0"])(
  "a downgrade to 3.0.0 rejects detected version %s",
  async (version) => {
    const f = fixture({
      detections: [detected("opencode", "3.2.0"), detected("opencode", version)],
      latest: "3.0.0",
    });
    const started = await runLifecycle(f.installs.start({ harness: "opencode", action: "update" }));
    expect(await f.settled(started.jobId)).toMatchObject({
      status: "failed",
      version,
      error: `The update command finished, but Substrate detects opencode ${version} instead of 3.0.0.`,
    });
  },
);

test("a downgrade succeeds only after the requested version is detected", async () => {
  const f = fixture({
    detections: [detected("opencode", "3.2.0"), detected("opencode", "3.0.0")],
    latest: "3.0.0",
  });
  const started = await runLifecycle(f.installs.start({ harness: "opencode", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({ status: "succeeded", version: "3.0.0" });
});

test("an upgrade accepts a detected version newer than its target", async () => {
  const f = fixture({
    detections: [detected("opencode", "3.0.0"), detected("opencode", "3.2.0")],
    latest: "3.1.0",
  });
  const started = await runLifecycle(f.installs.start({ harness: "opencode", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({ status: "succeeded", version: "3.2.0" });
});

test("a timeout fails the job rather than reporting user cancellation", async () => {
  const f = fixture({
    detections: [detected("claude", "2.1.300")],
    script: waitForever,
    timeoutMs: 100,
  });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error: "The update command timed out.",
  });
  expect(f.installs.running("claude")).toBe(false);
});

test("completed output can be drained in full and reports dropped output", async () => {
  const f = fixture({
    detections: [detected("claude", "2.1.300")],
    script: `process.stdout.write("x".repeat(100_000) + "\\nFinal diagnostic\\n"); process.exitCode = 1;`,
  });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  const first = await f.settled(started.jobId);
  expect(first).toMatchObject({ status: "failed", hasMore: true, outputTruncated: true });
  const last = f.installs.read({ jobId: started.jobId, cursor: first.cursor });
  expect(last.hasMore).toBe(false);
  expect(last.output).toEndWith("\nFinal diagnostic\n");
  expect(first.output.length + last.output.length).toBe(64 * 1024);
  expect(f.changes.at(-1)).toEqual({ ...last, output: first.output + last.output });
});

test("cancellation keeps the harness blocked until process cleanup finishes", async () => {
  const stopping = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = fixture({
    detections: [detected("claude", "2.1.300")],
    script: waitForever,
    stop: Effect.fnUntraced(function* (child) {
      yield* stopProcess(child);
      stopping.resolve();
      yield* Effect.promise(() => release.promise);
    }),
  });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  const cancelled = runLifecycle(f.installs.cancel({ jobId: started.jobId }));
  try {
    await stopping.promise;
    expect(f.installs.read({ jobId: started.jobId, cursor: 0 }).status).toBe("running");
    expect(f.installs.running("claude")).toBe(true);
  } finally {
    release.resolve();
    await cancelled;
  }
  expect(f.installs.read({ jobId: started.jobId, cursor: 0 }).status).toBe("cancelled");
  expect(f.resets()).toBe(1);
});

test("a spawn failure ends the job and releases the harness", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], spawnError: true });
  const started = await runLifecycle(f.installs.start({ harness: "claude", action: "update" }));
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error: "Cannot start the update command.",
  });
  expect(f.installs.running("claude")).toBe(false);
});

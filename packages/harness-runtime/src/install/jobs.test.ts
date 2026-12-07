import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AgentDetection } from "../acp/detect/detect.ts";
import { launch } from "../process/process.ts";
import { createInstalls } from "./jobs.ts";
import { detected, missing } from "./test-support.ts";
import { expect, test } from "bun:test";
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
}) {
  const detections = [...options.detections];
  const launches: { command: string; args: string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
  let resets = 0;
  const installs = createInstalls({
    cwd: tmpdir(),
    searchPath: async () => "C:\\search",
    resetSearchPath: () => {
      resets++;
    },
    inspect: async (_harness: HarnessKind) => {
      await options.detecting;
      return detections.length > 1 ? detections.shift()! : detections[0]!;
    },
    isBusy: () => options.busy ?? false,
    launch: (command, args, cwd, env) => {
      launches.push({ command, args, env });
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
  return { installs, launches, settled, resets: () => resets };
}

test("an update runs the CLI's own command on the search PATH and succeeds once the new CLI is detected", async () => {
  const f = fixture({
    detections: [detected("opencode", "2.4.3"), detected("opencode", "2.4.4")],
    script: String.raw`process.stdout.write("\x1b[32mUpdated\x1b[0m\n")`,
  });
  const started = await f.installs.start({ harness: "opencode", action: "update" });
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
  const started = await f.installs.start({ harness: "codex", action: "update" });
  expect(f.launches[0]!.env).toEqual({ PATH: "C:\\search", CODEX_NON_INTERACTIVE: "1" });
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error:
      "The update command finished, but Substrate still cannot use it: codex is not on PATH. If the CLI is installed, restart Substrate.",
  });
});

test("a command that exits with an error fails the job", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], script: "process.exit(3)" });
  const started = await f.installs.start({ harness: "claude", action: "update" });
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error: "The update command exited with code 3.",
  });
});

test("cancelling stops the command and ends the job cancelled", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], script: waitForever });
  const started = await f.installs.start({ harness: "claude", action: "update" });
  await f.installs.cancel({ jobId: started.jobId });
  expect((await f.settled(started.jobId)).status).toBe("cancelled");
  expect(f.installs.running("claude")).toBe(false);
});

test("a second start while the harness updates returns the running job", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], script: waitForever });
  const [first, second] = await Promise.all([
    f.installs.start({ harness: "claude", action: "update" }),
    f.installs.start({ harness: "claude", action: "update" }),
  ]);
  expect(second.jobId).toBe(first.jobId);
  expect(f.launches).toHaveLength(1);
  expect(f.installs.running("claude")).toBe(true);
  await f.installs.dispose();
});

test("an update still detecting when the host is disposed never starts its command", async () => {
  const detecting = Promise.withResolvers<void>();
  const f = fixture({ detections: [detected("claude", "2.1.300")], detecting: detecting.promise });
  const started = f.installs.start({ harness: "claude", action: "update" });
  const disposed = f.installs.dispose();
  detecting.resolve();
  await disposed;
  await rejects(started, { code: "disposed" });
  expect(f.launches).toEqual([]);
  expect(f.installs.running("claude")).toBe(false);
});

test("nothing runs while sessions of the harness are open", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], busy: true });
  await rejects(f.installs.start({ harness: "claude", action: "update" }), {
    code: "harness-busy",
  });
  expect(f.launches).toEqual([]);
});

test("a missing CLI is never installed: the owner installs it from the vendor's guide", async () => {
  const f = fixture({ detections: [missing("claude")] });
  await rejects(f.installs.start({ harness: "claude", action: "update" }), {
    code: "unsupported-capability",
  });
  expect(f.launches).toEqual([]);
});

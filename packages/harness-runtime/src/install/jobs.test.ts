import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AgentDetection } from "../acp/detect/detect.ts";
import { launch } from "../process/process.ts";
import { createInstalls } from "./jobs.ts";
import { detected, missing, powershell, windowsEnvironment } from "./test-support.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { tmpdir } from "node:os";

const waitForever = "setInterval(() => {}, 1000);";

/**
 * Jobs whose vendor command is replaced by a short script in this runtime. The fixture records
 * the command the job chose and runs the script instead.
 */
function fixture(options: { detections: AgentDetection[]; script?: string; busy?: boolean }) {
  const detections = [...options.detections];
  const launches: { command: string; args: string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
  let resets = 0;
  const installs = createInstalls({
    cwd: tmpdir(),
    ...windowsEnvironment,
    searchPath: async () => "C:\\search",
    resetSearchPath: () => {
      resets++;
    },
    inspect: async (_harness: HarnessKind) =>
      detections.length > 1 ? detections.shift()! : detections[0]!,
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

test("an install runs the vendor command on the search PATH and succeeds once the CLI is detected", async () => {
  const f = fixture({
    detections: [missing("claude"), detected("claude", "2.1.336")],
    script: String.raw`process.stdout.write("\x1b[32mClaude Code installed\x1b[0m\n")`,
  });
  const started = await f.installs.start({ harness: "claude", action: "install" });
  expect(f.launches).toEqual([
    {
      command: powershell,
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "irm https://claude.ai/install.ps1 | iex",
      ],
      env: { PATH: "C:\\search" },
    },
  ]);
  const state = await f.settled(started.jobId);
  expect(state).toMatchObject({ status: "succeeded", version: "2.1.336" });
  expect(state.output).toBe("> irm https://claude.ai/install.ps1 | iex\nClaude Code installed\n");
  expect(f.resets()).toBe(1);
});

test("an install that exits 0 but leaves no usable CLI fails with the reason", async () => {
  const f = fixture({ detections: [missing("codex")] });
  const started = await f.installs.start({ harness: "codex", action: "install" });
  expect(f.launches[0]!.env).toEqual({ PATH: "C:\\search", CODEX_NON_INTERACTIVE: "1" });
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error:
      "The install command finished, but Substrate still cannot use it: codex is not on PATH. If the CLI is installed, restart Substrate.",
  });
});

test("a command that exits with an error fails the job", async () => {
  const f = fixture({ detections: [missing("claude")], script: "process.exit(3)" });
  const started = await f.installs.start({ harness: "claude", action: "install" });
  expect(await f.settled(started.jobId)).toMatchObject({
    status: "failed",
    error: "The install command exited with code 3.",
  });
});

test("cancelling stops the command and ends the job cancelled", async () => {
  const f = fixture({ detections: [missing("claude")], script: waitForever });
  const started = await f.installs.start({ harness: "claude", action: "install" });
  await f.installs.cancel({ jobId: started.jobId });
  expect((await f.settled(started.jobId)).status).toBe("cancelled");
  expect(f.installs.running("claude")).toBe(false);
});

test("a second start while the harness installs returns the running job", async () => {
  const f = fixture({ detections: [missing("claude")], script: waitForever });
  const [first, second] = await Promise.all([
    f.installs.start({ harness: "claude", action: "install" }),
    f.installs.start({ harness: "claude", action: "install" }),
  ]);
  const third = await f.installs.start({ harness: "claude", action: "update" });
  expect(second.jobId).toBe(first.jobId);
  expect(third.jobId).toBe(first.jobId);
  expect(f.launches).toHaveLength(1);
  expect(f.installs.running("claude")).toBe(true);
  await f.installs.dispose();
});

test("an update runs the detected CLI's own update command", async () => {
  const f = fixture({
    detections: [detected("opencode", "2.4.3"), detected("opencode", "2.4.4")],
  });
  const started = await f.installs.start({ harness: "opencode", action: "update" });
  expect(f.launches).toEqual([
    { command: "C:\\bin\\opencode.exe", args: ["upgrade"], env: { PATH: "C:\\search" } },
  ]);
  expect(await f.settled(started.jobId)).toMatchObject({ status: "succeeded", version: "2.4.4" });
});

test("nothing runs while sessions of the harness are open", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")], busy: true });
  await rejects(f.installs.start({ harness: "claude", action: "update" }), {
    code: "harness-busy",
  });
  expect(f.launches).toEqual([]);
});

test("an installed CLI is not installed again", async () => {
  const f = fixture({ detections: [detected("claude", "2.1.300")] });
  await rejects(f.installs.start({ harness: "claude", action: "install" }), {
    code: "unsupported-capability",
  });
  expect(f.launches).toEqual([]);
});

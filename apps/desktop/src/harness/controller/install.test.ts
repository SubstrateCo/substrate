import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import type { InstallHarnessMethod } from "@substrate/contracts/harness/ipc";

import { fixture, installId } from "./test-support.ts";
import { describe, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

describe("desktop harness updates", () => {
  test("starts with only the harness and action and returns only the job state", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    expect(
      await f.controller.run("installHarness", { harness: "claude", action: "update" }),
    ).toEqual({
      jobId: installId,
      harness: "claude",
      action: "update",
      status: "running",
      output: "> claude update\n",
      cursor: 16,
      hasMore: false,
      outputTruncated: false,
    });
    expect(f.calls.at(-1)).toEqual({
      method: "installHarness",
      value: { harness: "claude", action: "update" },
    });
  });

  test("rejects malformed renderer input, and any install, before it reaches the worker", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    const malformed: [InstallHarnessMethod, IpcValue][] = [
      ["installHarness", { harness: "claude", action: "install" }],
      ["installHarness", { harness: "claude", action: "update", command: "rm -rf ~" }],
      ["installHarness", { harness: "claude", action: "uninstall" }],
      ["readInstall", { jobId: "../other", cursor: 0 }],
      ["cancelInstall", { jobId: installId, harness: "claude" }],
    ];
    for (const [method, value] of malformed) await rejects(f.controller.run(method, value));
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
  });

  test("a read that answers for another job fails", async () => {
    const f = fixture(undefined, [], {
      installState: { jobId: "0b0e4c1a-0000-4000-8000-000000000000" },
    });
    await f.controller.run("synchronize");
    await rejects(f.controller.run("readInstall", { jobId: installId, cursor: 0 }));
  });

  test("an update refused for open sessions keeps its reason", async () => {
    const f = fixture(undefined, [], { failInstall: "harness-busy" });
    await f.controller.run("synchronize");
    await rejects(f.controller.run("installHarness", { harness: "claude", action: "update" }), {
      code: "harness-busy",
    });
  });

  test("needs a synchronized worker", async () => {
    const f = fixture();
    await rejects(
      f.controller.run("installHarness", { harness: "claude", action: "update" }),
      /Harness unavailable/,
    );
  });
});

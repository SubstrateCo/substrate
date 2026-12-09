import { discoverModels } from "../models/discover.ts";
import { connectHarness } from "../registry.ts";
import * as detection from "./detect/detect.ts";
import {
  codexExecutionConfig,
  executionProfile,
  isolatedCodexLaunch,
  requireExecutionIsolation,
} from "./isolation.ts";
import { expect, test } from "bun:test";
import { spyOn } from "bun:test";
import { rejects } from "node:assert/strict";

test("Codex execution confines commands without relocating trusted auth or state", async () => {
  const launch = await isolatedCodexLaunch({
    harness: "codex",
    command: "node",
    args: ["adapter.js"],
    version: "2.8.0",
    env: { PATH: "/tools", CODEX_PATH: "/codex" },
  });
  expect(launch.command).toBe("node");
  expect(launch.args).toEqual(["adapter.js"]);
  expect(launch.env).not.toHaveProperty("CODEX_HOME");
  expect(launch.env).not.toHaveProperty("HOME");
  expect(launch.env).not.toHaveProperty("OPENCODE_DB");
  expect(launch.env?.CODEX_CONFIG).toBe(launch.env?.CODEX_STARTUP_CONFIG);
});

test("the native Windows policy requires MXC and forbids widening approvals", () => {
  const config = codexExecutionConfig("/private/scratch", "/tools", "win32");
  expect(config.windows).toEqual({ sandbox: "mxc" });
  expect(config.default_permissions).toBe(executionProfile);
  expect(config.permissions[executionProfile].filesystem).toMatchObject({
    ":root": "deny",
    ":minimal": "read",
    ":tmpdir": "deny",
    ":slash_tmp": "deny",
    "/private/scratch": "write",
  });
  expect(config.approval_policy.granular).toMatchObject({
    sandbox_approval: false,
    request_permissions: false,
    mcp_elicitations: true,
  });
  expect(config.features.hooks).toBe(false);
  expect(config.features.shell_snapshot).toBe(false);
  expect(config.shell_environment_policy.inherit).toBe("none");
});

test("non-Windows native confinement does not pretend to select the Windows MXC backend", () => {
  expect(codexExecutionConfig(undefined, "/tools", "darwin")).not.toHaveProperty("windows");
});

test("unsupported harness isolation refuses startup before accessing native services", async () => {
  for (const harness of ["opencode", "claude"] as const) {
    expect(() => requireExecutionIsolation(harness)).toThrow("isolation requires");
    await rejects(
      isolatedCodexLaunch({
        harness,
        command: "must-not-launch",
        args: [],
        version: "1",
      }),
      { code: "unsupported-capability" },
    );
  }
});

test("OpenCode session and catalog paths never launch the personal service", async () => {
  const native = spyOn(detection, "requireAgent").mockImplementation(async () => {
    throw new Error("Native service access is forbidden in this test.");
  });
  try {
    await rejects(
      connectHarness(
        "opencode",
        {
          directory: "/unused",
          emit() {},
        },
        "",
      ),
      { code: "unsupported-capability" },
    );
    expect(await discoverModels("opencode", "/unused")).toEqual({
      harness: "opencode",
      status: "unavailable",
      models: [],
    });
    expect(native).not.toHaveBeenCalled();
  } finally {
    native.mockRestore();
  }
});

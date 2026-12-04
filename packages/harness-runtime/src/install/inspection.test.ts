import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AgentDetection } from "../acp/detect/detect.ts";
import { inspectHarness } from "./inspection.ts";
import { detected, missing, windowsEnvironment } from "./test-support.ts";
import { expect, test } from "bun:test";

function inspect(
  harness: HarnessKind,
  detection: AgentDetection,
  options: { latest?: string; busy?: boolean } = {},
) {
  return inspectHarness(harness, {
    detect: async () => detection,
    latest: async () => options.latest,
    isBusy: () => options.busy ?? false,
    environment: async () => ({ ...windowsEnvironment, path: "C:\\search" }),
  });
}

test("a missing CLI reports why and the vendor command that installs it", async () => {
  expect(await inspect("claude", missing("claude"))).toEqual({
    harness: "claude",
    available: false,
    docsUrl: "https://code.claude.com/docs/en/setup",
    missing: { code: "not-installed", message: "claude is not on PATH." },
    install: { command: "irm https://claude.ai/install.ps1 | iex" },
  });
});

test("a CLI that runs but is broken offers no install, only its docs", async () => {
  const inspection = await inspect("codex", {
    harness: "codex",
    code: "broken",
    reason: "codex --version failed.",
  });
  expect(inspection.install).toBeUndefined();
  expect(inspection.missing?.code).toBe("broken");
});

test("a CLI older than its latest release offers its own update, marked busy while sessions run", async () => {
  expect(
    await inspect("claude", detected("claude", "2.1.319"), { latest: "2.1.336", busy: true }),
  ).toMatchObject({
    available: true,
    version: "2.1.319",
    update: { latest: "2.1.336", command: "claude update", required: false, busy: true },
  });
});

test("a CLI on its latest release offers no update", async () => {
  const inspection = await inspect("claude", detected("claude", "2.1.336"), { latest: "2.1.336" });
  expect(inspection.update).toBeUndefined();
});

test("a CLI older than Substrate supports requires its update, even without a known release", async () => {
  const inspection = await inspect("opencode", {
    harness: "opencode",
    code: "below-minimum",
    reason: "opencode 2.1.0 is older than 2.3.2.",
    cli: { command: "C:\\bin\\opencode.exe", version: "2.1.0" },
  });
  expect(inspection).toMatchObject({
    available: false,
    version: "2.1.0",
    missing: { code: "below-minimum" },
    update: { command: "opencode upgrade", required: true, busy: false },
  });
  expect(inspection.install).toBeUndefined();
});

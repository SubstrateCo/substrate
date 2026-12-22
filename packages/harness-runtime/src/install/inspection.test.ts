import { inspectHarness } from "./inspection.ts";
import { detected, missing } from "./test-support.ts";
import { expect, test } from "bun:test";

test("a missing CLI reports why and links to the vendor's install guide", () => {
  expect(inspectHarness(missing("claude"))).toEqual({
    harness: "claude",
    available: false,
    docsUrl: "https://code.claude.com/docs/en/setup",
    missing: { code: "not-installed", message: "claude is not on PATH." },
  });
});

test("a CLI older than its latest release offers its own update", () => {
  expect(inspectHarness(detected("claude", "2.1.319"), "2.1.336")).toMatchObject({
    available: true,
    version: "2.1.319",
    update: { latest: "2.1.336", command: "claude update", required: false },
  });
});

test("a CLI on its latest release offers no update", () => {
  const inspection = inspectHarness(detected("claude", "2.1.336"), "2.1.336");
  expect(inspection.update).toBeUndefined();
});

test("a CLI older than Substrate supports requires its update, even without a known release", () => {
  const inspection = inspectHarness({
    harness: "opencode",
    code: "below-minimum",
    reason: "opencode 2.1.0 is older than 2.3.2.",
    cli: { command: "C:\\bin\\opencode.exe", version: "2.1.0" },
  });
  expect(inspection).toMatchObject({
    available: false,
    version: "2.1.0",
    missing: { code: "below-minimum" },
    update: { command: "opencode upgrade", required: true },
  });
});

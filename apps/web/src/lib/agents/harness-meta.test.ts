import { harnessSetupState } from "./harness-meta";
import { expect, test } from "bun:test";

const docsUrl = "https://code.claude.com/docs/en/setup";

test("an available harness offers an update only when a newer release exists", () => {
  expect(
    harnessSetupState({ harness: "claude", available: true, version: "2.1.336", docsUrl }),
  ).toEqual({ kind: "available", version: "2.1.336", update: undefined });
  expect(
    harnessSetupState({
      harness: "claude",
      available: true,
      version: "2.1.319",
      docsUrl,
      update: { latest: "2.1.336", command: "claude update", required: false, busy: true },
    }),
  ).toEqual({ kind: "available", version: "2.1.319", update: { latest: "2.1.336", busy: true } });
});

test("a CLI older than Substrate supports needs its update before anything else", () => {
  expect(
    harnessSetupState({
      harness: "opencode",
      available: false,
      version: "2.1.0",
      docsUrl,
      missing: { code: "below-minimum", message: "opencode 2.1.0 is older than 2.3.2." },
      update: { command: "opencode upgrade", required: true, busy: false },
    }),
  ).toEqual({ kind: "update-required", version: "2.1.0", busy: false });
});

test("a missing CLI offers the vendor install, or its docs when Substrate cannot install it", () => {
  const missing = { code: "not-installed" as const, message: "claude is not on PATH." };
  expect(
    harnessSetupState({
      harness: "claude",
      available: false,
      docsUrl,
      missing,
      install: { command: "irm https://claude.ai/install.ps1 | iex" },
    }),
  ).toEqual({ kind: "install", command: "irm https://claude.ai/install.ps1 | iex" });
  expect(harnessSetupState({ harness: "claude", available: false, docsUrl, missing })).toEqual({
    kind: "missing",
    message: "claude is not on PATH.",
    docsUrl,
  });
});

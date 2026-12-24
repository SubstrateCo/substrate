import type { HarnessInspection, HarnessModelCatalog } from "@substrate/contracts/harness-runtime";

import { canUseHarness, defaultHarness, harnessReadiness } from "./harness-readiness";
import { expect, test } from "bun:test";

const docsUrl = "https://example.com/docs";
const installed: HarnessInspection = { harness: "claude", available: true, docsUrl };
const catalog = (status: HarnessModelCatalog["status"]): HarnessModelCatalog => ({
  harness: "claude",
  status,
  models: [],
});

test("an installed harness is ready only once its catalog shows a signed-in account", () => {
  const read = (catalogValue?: HarnessModelCatalog, error = false) =>
    harnessReadiness({ desktop: true, inspection: installed, catalog: catalogValue, error });
  expect(read()).toBe("checking");
  expect(read(catalog("sign-in"))).toBe("sign-in");
  expect(read(catalog("ready"))).toBe("ready");
  expect(read(undefined, true)).toBe("error");
});

test("a harness that is missing or too old says what to do before any catalog loads", () => {
  const read = (inspection: HarnessInspection) =>
    harnessReadiness({ desktop: true, inspection, catalog: undefined, error: false });
  expect(
    read({
      ...installed,
      available: false,
      missing: { code: "not-installed", message: "claude is not on PATH." },
    }),
  ).toBe("install");
  expect(
    read({
      ...installed,
      available: false,
      update: { command: "npm i", required: true, busy: false },
    }),
  ).toBe("update-required");
  expect(read({ ...installed, available: false })).toBe("missing");
});

test("only a ready harness lets the owner continue on the desktop; elsewhere the choice is free", () => {
  const blocked = [
    "checking",
    "sign-in",
    "install",
    "update-required",
    "missing",
    "error",
  ] as const;
  for (const readiness of blocked) expect(canUseHarness(readiness)).toBe(false);
  expect(canUseHarness("ready")).toBe(true);
  expect(
    canUseHarness(
      harnessReadiness({ desktop: false, inspection: undefined, catalog: undefined, error: false }),
    ),
  ).toBe(true);
});

test("a new agent starts on the first ready harness and waits while none is ready yet", () => {
  const unavailable = {
    opencode: "install",
    claude: "missing",
    codex: "install",
    antigravity: "install",
  } as const;
  expect(defaultHarness({ ...unavailable, codex: "ready", antigravity: "ready" })).toBe("codex");
  expect(defaultHarness({ ...unavailable, claude: "checking", antigravity: "ready" })).toBe(
    "antigravity",
  );
  expect(
    defaultHarness({ ...unavailable, antigravity: "checking", codex: "sign-in" }),
  ).toBeUndefined();
  expect(defaultHarness({ ...unavailable, codex: "sign-in" })).toBe("codex");
  expect(defaultHarness(unavailable)).toBe("opencode");
});

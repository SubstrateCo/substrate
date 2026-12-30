import { scenarios } from "./scenarios.ts";
import { devScenarios, selectScenarios } from "./selection.ts";
import { pickTargets } from "./targets.ts";
import { expect, test } from "bun:test";

test("Codex aliases resolve to canonical targets without changing OpenCode defaults", () => {
  expect(pickTargets("terra,sol").map(({ label, harness }) => ({ label, harness }))).toEqual([
    { label: "terra", harness: "opencode" },
    { label: "sol", harness: "opencode" },
  ]);
  expect(pickTargets(" terra,sol ", "codex")).toEqual([
    { label: "codex-terra", harness: "codex", model: "gpt-6.1-terra" },
    { label: "codex-sol", harness: "codex", model: "gpt-6.1-sol" },
  ]);
  expect(pickTargets("codex-terra,codex-sol")).toEqual(pickTargets("terra,sol", "codex"));
});

test("model selection rejects unknown targets, harnesses and conflicting harnesses", () => {
  expect(() => pickTargets("terra", "missing")).toThrow("Unknown harness missing");
  expect(() => pickTargets("missing", "codex")).toThrow("Unknown model missing");
  expect(() => pickTargets("sonnet", "codex")).toThrow("not available with harness codex");
  expect(() => pickTargets("codex-terra", "opencode")).toThrow("uses harness codex, not opencode");
  expect(() => pickTargets("terra", "claude")).toThrow("uses harness opencode, not claude");
});

test("default work budget is five hard goal and composition scenarios", () => {
  const selected = selectScenarios({});
  expect(selected.map((entry) => entry.id).sort()).toEqual([...devScenarios].sort());
  expect(selected).toHaveLength(5);
});

test("explicit all and focused selections are not limited by the dev suite", () => {
  expect(selectScenarios({ suite: "all" }).map((entry) => entry.id)).toEqual(
    scenarios.map((entry) => entry.id),
  );
  expect(selectScenarios({ scenarios: "contact-phone" }).map((entry) => entry.id)).toEqual([
    "contact-phone",
  ]);
  expect(
    selectScenarios({ areas: "contacts" }).some(
      (entry) => entry.id === "contact-from-conversation",
    ),
  ).toBe(true);
  expect(selectScenarios({ areas: "contacts" }).every((entry) => entry.area === "contacts")).toBe(
    true,
  );
  for (const suite of [
    "dev",
    "core",
    "batch",
    "priority",
    "stress",
    "frontier",
    "collaboration",
    "ontology",
    "regression",
    "reliability",
    "holdout",
  ])
    expect(selectScenarios({ suite }).length).toBeGreaterThan(0);
});

test("selection rejects unknown names and empty intersections before work starts", () => {
  expect(() => selectScenarios({ suite: "missing" })).toThrow("Unknown suite");
  expect(() => selectScenarios({ scenarios: "missing" })).toThrow("Unknown scenario");
  expect(() => selectScenarios({ areas: "missing" })).toThrow("Unknown area");
  expect(() => selectScenarios({ core: true, suite: "all" })).toThrow("Choose either");
  expect(() => selectScenarios({ suite: "dev", scenarios: "contact-phone" })).toThrow(
    "No scenario",
  );
});

test("holdout does not reuse regression cases", () => {
  const regression = new Set(selectScenarios({ suite: "regression" }).map((entry) => entry.id));
  expect(selectScenarios({ suite: "holdout" }).filter((entry) => regression.has(entry.id))).toEqual(
    [],
  );
});

test("collaboration selects large multi-domain cases and existing correction controls", () => {
  const selected = selectScenarios({ suite: "collaboration" }).map((entry) => entry.id);
  for (const id of [
    "collaboration-hiring-correction",
    "collaboration-procurement-round-trip",
    "collaboration-large-events",
    "collaboration-large-onboarding",
    "collaboration-overlap-independent",
    "collaboration-overlap-duplicate",
    "collaboration-dispatch-recovery",
    "collaboration-dispatch-continuity",
    "collaboration-fulfillment-uncertain-write",
    "collaboration-sales-noise",
    "collaboration-marketing-handoff-stop",
    "thread-reply-mid-turn",
  ])
    expect(selected).toContain(id);
  expect(selectScenarios({ suite: "reliability" }).map((entry) => entry.id)).toContain(
    "investigation-logistics-access-denied",
  );
});

import { scenarios } from "./scenarios.ts";
import { devScenarios, selectScenarios } from "./selection.ts";
import { expect, test } from "bun:test";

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

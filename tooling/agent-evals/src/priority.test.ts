import { frontierScenarios } from "./frontier.ts";
import { priorityCoverage, priorityScenarios, priorityToolsets } from "./priority.ts";
import { scenarios } from "./scenarios.ts";
import { stressScenarios } from "./stress.ts";
import { expect, test } from "bun:test";

test("the priority suite names existing scenarios exactly once", () => {
  const known = new Set(scenarios.map((scenario) => scenario.id));
  expect(priorityScenarios.length).toBeGreaterThan(40);
  expect(new Set(priorityScenarios).size).toBe(priorityScenarios.length);
  expect(priorityScenarios.filter((id) => !known.has(id))).toEqual([]);
  expect(priorityToolsets[0]?.name).toBe("Workspace search & messaging");
});

test("the harder suite names existing challenges exactly once", () => {
  const known = new Set(scenarios.map((scenario) => scenario.id));
  expect(new Set(stressScenarios).size).toBe(stressScenarios.length);
  expect(stressScenarios.filter((id) => !known.has(id))).toEqual([]);
  expect(stressScenarios.filter((id) => id.startsWith("hard-"))).toHaveLength(5);
});

test("the frontier suite names existing challenges exactly once", () => {
  const known = new Set(scenarios.map((scenario) => scenario.id));
  expect(new Set(frontierScenarios).size).toBe(frontierScenarios.length);
  expect(frontierScenarios.filter((id) => !known.has(id))).toEqual([]);
});

test("coverage separates model results, repeats, missing scenarios and unsupported tools", () => {
  const report = priorityCoverage([
    { scenario: "catch-up", model: "terra", success: true },
    { scenario: "catch-up", model: "terra", success: false },
    { scenario: "catch-up", model: "sol", success: false },
  ]);
  expect(report).toContain("| Workspace search & messaging | terra | 1 / 2 | 1 / 8 |");
  expect(report).toContain("| Workspace search & messaging | sol | 0 / 1 | 1 / 8 |");
  expect(report).toContain("| Calendar | terra | Not measured | 0 / 5 |");
  expect(report).toContain("| Web research & browser tools | terra | Not measured | 0 / 1 |");
  expect(report).toContain("browser diagnostics are not measured");
});

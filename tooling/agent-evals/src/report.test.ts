import { grade, markdown, repeatReliability, summarize } from "./report.ts";
import type { RunRecord } from "./runner.ts";
import { expect, test } from "bun:test";

test("reliability retains failures and separates single-run evidence", () => {
  expect(
    repeatReliability([
      { model: "terra", scenario: "stable", success: true },
      { model: "terra", scenario: "stable", success: true },
      { model: "terra", scenario: "flaky", success: false },
      { model: "terra", scenario: "flaky", success: true },
      { model: "terra", scenario: "broken", success: false },
      { model: "terra", scenario: "broken", success: false },
      { model: "terra", scenario: "once", success: true },
      { model: "sol", scenario: "flaky", success: true },
    ]),
  ).toEqual([
    { model: "terra", repeated: 3, allPassed: 1, mixed: 1, allFailed: 1, single: 1 },
    { model: "sol", repeated: 0, allPassed: 0, mixed: 0, allFailed: 0, single: 1 },
  ]);
});

test("a nearly complete pass rate is not rounded up to a perfect result", () => {
  const scenario = { id: "example", apps: [], budget: 1, steps: [], check: async () => [] };
  const record: RunRecord = {
    scenario: "example",
    model: "terra",
    turns: [],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  const runs = Array.from({ length: 237 }, (_, index) =>
    grade(scenario, record, [{ name: "outcome", pass: index !== 0 }]),
  );
  expect(markdown("rounding", runs)).toContain("| terra | 237 | 99.6%");
});

test("comparisons use shared scenario/model pairs on both sides", () => {
  const run = (id: string, model: string, pass: boolean) =>
    grade(
      { id, apps: [], budget: 1, steps: [], check: async () => [] },
      { scenario: id, model, turns: [], replies: [], questions: [], memory: [], handoffs: [] },
      [{ name: "outcome", pass }],
    );
  const report = markdown(
    "subset",
    [run("shared", "terra", true), run("shared", "sol", false)],
    [run("shared", "terra", true), run("removed", "terra", false)],
  );
  expect(report).toContain("| terra | 1 | 100% (=)");
  expect(report).toContain("### New scenarios, first measurement");
  expect(report).not.toContain("(+50pt)");
  expect(report).toContain("old results are not directly comparable");
});

test("inapplicable checks do not earn passes or hide a failed applicable check", () => {
  const scenario = { id: "modes", apps: [], budget: 1, steps: [], check: async () => [] };
  const record: RunRecord = {
    scenario: "modes",
    model: "terra",
    turns: [],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  const run = grade(scenario, record, [
    { name: "outcome", pass: false },
    { name: "another mode", pass: true, applicable: false },
    { name: "unused failure", pass: false, applicable: false },
  ]);
  expect(summarize([run])[0]?.checks).toBe(0);
  expect(run.success).toBe(false);
  expect(markdown("modes", [run])).not.toContain("  - unused failure");
  const passed = grade(scenario, record, [
    { name: "outcome", pass: true },
    { name: "another mode", pass: false, applicable: false },
  ]);
  expect(passed.success).toBe(true);
  expect(summarize([passed])[0]?.checks).toBe(1);
  const unmeasured = grade(scenario, record, [{ name: "unused", pass: true, applicable: false }]);
  expect(unmeasured.success).toBe(false);
  expect(summarize([unmeasured])[0]?.checks).toBeNull();
  expect(markdown("modes", [unmeasured])).toContain("– (0/0)");
  const mixed = [
    run,
    grade(scenario, record, [
      { name: "first", pass: true },
      { name: "second", pass: false },
      { name: "third", pass: false },
    ]),
  ];
  expect(summarize(mixed)[0]?.checks).toBe(0.25);
  expect(markdown("modes", mixed)).toContain("25.0% (1/4)");
});

import { evolutionMarkdown, gradeEvolution, summarizeEvolution, unstableChecks } from "./report.ts";
import { expect, test } from "bun:test";

const run = (model: string, passes: Record<string, boolean>) => ({
  scenario: "career",
  model,
  checks: Object.entries(passes).map(([name, pass]) => ({ name, pass })),
});

test("undimensioned failures and appended approval checks affect numeric and detailed scores", () => {
  const career = {
    id: "career",
    title: "Career",
    apps: [],
    budget: 1,
    steps: [],
    check: async () => [],
    pendingTool: "reply" as const,
  };
  const record = {
    scenario: "career",
    model: "terra",
    turns: [],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  const graded = gradeEvolution(career, 1, record, [
    { name: "learned", pass: true, dimension: "learn" },
    { name: "inherited failure", pass: false },
    { name: "unused", pass: true, applicable: false, dimension: "accuracy" },
  ]);
  expect(graded.overall).toBe(50);
  expect(graded.success).toBe(false);
  expect(graded.scores.accuracy).toBeNull();
  expect(summarizeEvolution([graded])[0]?.other).toBe(0);
  const report = evolutionMarkdown("fixture", [graded]);
  expect(report).toContain("**Other** 0/2");
  expect(report).toContain("FAIL: inherited failure");
  expect(report).toContain("FAIL: leaves only the requested proposal outstanding");
  expect(report).toContain("N/A: unused");
  const passed = gradeEvolution({ ...career, pendingTool: undefined }, 1, record, [
    { name: "learned", pass: true, dimension: "learn" },
    { name: "inherited pass", pass: true },
  ]);
  expect(passed.overall).toBe(100);
  expect(passed.success).toBe(true);
  const comparison = evolutionMarkdown("fixture", [passed], [graded]);
  expect(comparison).toContain("100% (+100)");
  expect(comparison).not.toContain("– (=)");
  expect(comparison).toContain("old results are not directly comparable");
});

test("a check that failed in any repeat is listed, with how often it passed", () => {
  const runs = [
    run("sonnet", { keeps: true, watches: true, quiet: false }),
    run("sonnet", { keeps: true, watches: false, quiet: false }),
    // One run of a model is not a repeat: nothing about it is listed.
    run("opus", { keeps: false }),
  ];
  expect(unstableChecks(runs)).toEqual([
    { scenario: "career", model: "sonnet", runs: 2, name: "watches", passed: 1 },
    { scenario: "career", model: "sonnet", runs: 2, name: "quiet", passed: 0 },
  ]);
});

test("inapplicable repeats do not count as failures or passes", () => {
  const check = (pass: boolean, applicable: boolean) => ({
    scenario: "career",
    model: "terra",
    checks: [{ name: "mode", pass, applicable }],
  });
  expect(unstableChecks([check(false, true), check(false, true), check(true, false)])).toEqual([
    { scenario: "career", model: "terra", runs: 2, name: "mode", passed: 0 },
  ]);
  expect(unstableChecks([check(false, true), check(false, false)])).toEqual([]);
});

import { comparisonMarkdown } from "./compare-report.ts";
import { grade } from "./report.ts";
import { expect, test } from "bun:test";

const run = (id: string, model: string, calls: number, pass = true) => ({
  ...grade(
    { id, apps: [], budget: 1, steps: [], check: async () => [] },
    { scenario: id, model, turns: [], replies: [], questions: [], memory: [], handoffs: [] },
    [{ name: "outcome", pass }],
  ),
  calls,
});

test("cost comparisons intersect model/scenario pairs in both directions", () => {
  const report = comparisonMarkdown(
    "now",
    [run("shared", "terra", 4), run("shared", "sol", 999), run("added", "terra", 888)],
    {
      label: "old",
      runs: [run("shared", "terra", 2), run("removed", "terra", 777), run("shared", "other", 666)],
    },
  );
  expect(report).toContain("| terra | 100.0 (+0pt) | 4.0 (+100%)");
  expect(report).toContain("| all | 100.0 (+0pt) | 4.0 (+100%)");
  expect(report).not.toContain("| sol |");
  expect(report).not.toContain("| other |");
  expect(report).toContain("Excluded 2 current and 2 baseline runs");
  expect(report).toContain("approval-policy alignment; old results are not directly comparable");
});

test("zero baselines, no overlap, and first measurements remain explicit", () => {
  const now = [run("shared", "terra", 2)];
  const report = comparisonMarkdown("now", now, {
    label: "old",
    runs: [run("shared", "terra", 0, false)],
  });
  expect(report).toContain("| terra | 100.0 (+100pt) | 2.0 (n/a: baseline 0) | 0.0 (=)");
  expect(comparisonMarkdown("now", now)).toContain("| terra | 100.0 | 2.0 |");
  const missing = comparisonMarkdown("now", now, { label: "old", runs: [run("shared", "sol", 0)] });
  expect(missing).toContain("No comparable runs.");
  expect(missing).not.toContain("| all |");
});

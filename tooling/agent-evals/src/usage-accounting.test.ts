import { comparisonMarkdown } from "./compare-report.ts";
import { grade, usageTotals } from "./report.ts";
import type { RunRecord } from "./runner.ts";
import { expect, test } from "bun:test";

const scenario = { id: "usage", apps: [], budget: 1, steps: [], check: async () => [] };
function run(usages: RunRecord["turns"][number]["attemptUsages"]) {
  return grade(
    scenario,
    {
      scenario: "usage",
      model: "model",
      replies: [],
      questions: [],
      memory: [],
      handoffs: [],
      turns: [
        {
          envelope: "",
          status: "completed",
          ms: 1250,
          calls: [],
          nativeItems: [],
          nativeFailed: [],
          permissionPrompts: [],
          text: "",
          attemptUsages: usages,
          usage: usages?.at(-1),
        },
      ],
    },
    [{ name: "finished", pass: true }],
  );
}

test("usage distinguishes absent counters, zero, and partial recovery evidence", () => {
  expect(run([undefined]).inputTokens).toBeNull();
  expect(run([{ inputTokens: 0, outputTokens: 0 }]).inputTokens).toBe(0);
  const partial = run([{ inputTokens: 100, outputTokens: 10 }, undefined]);
  expect(partial.inputTokens).toBeNull();
  expect(partial.usageCoverage).toEqual({ attempts: 2, input: 1, output: 1 });
  expect(usageTotals([]).outputTokens).toBeNull();
});

test("recovery sums all attempts and input cache tokens are not added twice", () => {
  const graded = run([
    { inputTokens: 100, outputTokens: 10, cachedInputTokens: 80 },
    { inputTokens: 200, outputTokens: 20, cachedInputTokens: 150 },
  ]);
  expect(graded.inputTokens).toBe(300);
  expect(graded.outputTokens).toBe(30);
  expect(comparisonMarkdown("cache", [graded])).toContain("| unknown | 300.0 | 30.0 |");
  const unknown = comparisonMarkdown("missing", [run([undefined])]);
  expect(unknown).toContain("| unknown | unknown | unknown |");
});

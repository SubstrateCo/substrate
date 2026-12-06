import { unstableChecks } from "./report.ts";
import { expect, test } from "bun:test";

const run = (model: string, passes: Record<string, boolean>) => ({
  scenario: "career",
  model,
  checks: Object.entries(passes).map(([name, pass]) => ({ name, pass })),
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

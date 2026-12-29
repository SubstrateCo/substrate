import { runScenario } from "./runner.ts";
import { expect, test } from "bun:test";

test("direct scenario execution refuses an unmarked worker before accessing the database", async () => {
  const previous = process.env.EVALS_ISOLATED;
  process.env.EVALS_ISOLATED = "0";
  try {
    // SAFETY: invalid arguments must never be accessed before the worker isolation check.
    expect(
      runScenario(undefined as never, "", undefined as never, undefined as never),
    ).rejects.toThrow("Evaluation workers require EVALS_ISOLATED=1 inside Docker");
  } finally {
    if (previous === undefined) delete process.env.EVALS_ISOLATED;
    else process.env.EVALS_ISOLATED = previous;
  }
});

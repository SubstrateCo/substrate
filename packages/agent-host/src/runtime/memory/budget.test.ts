import { MemoryBudget, memoryTokens } from "./budget.ts";
import { expect, test } from "bun:test";

test("a cold memory budget retains under 2 MiB of heap and bounds multilingual text", () => {
  // Isolate the import from the test runner's shared module cache.
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      "-e",
      `Bun.gc(true);
       const before = process.memoryUsage().heapUsed;
       const { MemoryBudget } = await import("./budget.ts");
       const budget = new MemoryBudget();
       const small = budget.include("短い回答");
       const large = budget.include("界".repeat(5000));
       Bun.gc(true);
       console.log(JSON.stringify({ small, large, bytes: process.memoryUsage().heapUsed - before }));`,
    ],
    cwd: import.meta.dir,
  });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  const sample = JSON.parse(result.stdout.toString());
  expect(sample).toMatchObject({ small: true, large: false });
  expect(sample.bytes).toBeLessThan(2 * 1024 * 1024);
});

test("the combined 4,000-token budget includes the prefix, escaped text and omission notice", () => {
  const prefix = "## What you remember\n\n- Keep answers short.";
  const budget = new MemoryBudget(prefix);
  budget.require("Your owner gave you these standing rules:\n- Keep answers short.");
  let accepted = "";
  for (let index = 0; index < 50; index++) {
    const entry = `+ [${index}] (notes) ${"<&".repeat(250)}\n`;
    if (budget.include(entry)) accepted += entry;
    else budget.omit();
  }
  const escaped = accepted.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  expect(memoryTokens(prefix + escaped + budget.notice())).toBeLessThanOrEqual(4000);
  expect(accepted.length).toBeGreaterThan(0);
  expect(budget.notice()).toContain("search_memory");
});

test("required rules fail explicitly instead of being silently dropped", () => {
  expect(() => new MemoryBudget("## What you remember\n" + "rule ".repeat(5000))).toThrow(
    "Profile memory exceeds",
  );
});

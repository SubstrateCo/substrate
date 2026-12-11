import { MemoryBudget, memoryTokens } from "./budget.ts";
import { expect, test } from "bun:test";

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

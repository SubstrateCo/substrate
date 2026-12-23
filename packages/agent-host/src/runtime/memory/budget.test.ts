import { MemoryBudget } from "./budget.ts";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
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

const entry = gen
  .record({
    fragment: gen.constantFrom("a", "界", "🌿", "&", "<", ">", "a<&>界"),
    count: gen.int(0, 500),
  })
  .map(({ fragment, count }) => fragment.repeat(count));

propTest(
  "escaped rules and entries share the budget; a rejected entry leaves room for an exact fit",
  property(gen.bool(), entry, gen.array(entry, { maxLength: 8 }), (hasProfile, rules, entries) => {
    const bytes = (text: string) => new TextEncoder().encode(text).length;
    const escape = (text: string) =>
      text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const profile = hasProfile ? "## What you remember\n\n- Keep answers short." : "";
    const budget = new MemoryBudget(`Unrelated instructions\n${profile}`);
    expect(budget.notice()).toBe("");
    budget.require(rules);
    let delivered = profile + escape(rules);
    let omitted = 0;
    // Each block rounds up separately. Framing and the omission notice reserve 256 tokens.
    let remaining =
      4000 - 256 - Math.ceil(bytes(profile) / 3) - Math.ceil(bytes(escape(rules)) / 3);
    for (const text of entries) {
      const escaped = escape(text);
      const cost = Math.ceil(bytes(escaped) / 3);
      expect(budget.fits(text)).toBe(cost <= remaining);
      expect(budget.include(text)).toBe(cost <= remaining);
      if (cost <= remaining) {
        remaining -= cost;
        delivered += escaped;
      } else {
        budget.omit();
        omitted++;
      }
    }
    const exact = "x".repeat(remaining * 3);
    expect(budget.include(exact + "x")).toBe(false);
    budget.omit();
    omitted++;
    expect(budget.include(exact)).toBe(true);
    expect(budget.fits("x")).toBe(false);
    expect(budget.notice()).toBe(
      `${omitted} memory entries omitted to fit the context budget. They remain stored. Use search_memory with a query or scope to retrieve them.`,
    );
    expect(bytes(delivered + exact + budget.notice())).toBeLessThanOrEqual(12_000);
  }),
);

test("required rules fail explicitly instead of being silently dropped", () => {
  expect(() => new MemoryBudget("## What you remember\n" + "rule ".repeat(5000))).toThrow(
    "Profile memory exceeds",
  );
});

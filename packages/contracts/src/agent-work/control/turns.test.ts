import { turnUsageSchema } from "./turns.ts";
import { expect, test } from "bun:test";

test("host usage accepts per-model rows without replacing aggregate counters", () => {
  const usage = {
    inputTokens: 10,
    outputTokens: 2,
    modelUsage: [
      { model: "main", inputTokens: 10, outputTokens: 2 },
      { model: "helper", inputTokens: 5, outputTokens: 1 },
    ],
  };
  expect(turnUsageSchema.parse(usage)).toEqual(usage);
});

test("host usage rejects invalid per-model identities and counters", () => {
  for (const row of [
    { model: "" },
    { model: "main", inputTokens: -1 },
    { model: "main", outputTokens: Infinity },
    { model: "main", totalTokens: "10" },
  ]) {
    expect(turnUsageSchema.safeParse({ modelUsage: [row] }).success).toBe(false);
  }
});

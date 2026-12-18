import { normalizePromptUsage, promptResult } from "./events.ts";
import { expect, test } from "bun:test";

test("prompt usage keeps zero token counts and omits null native counts", () => {
  expect(
    promptResult({
      stopReason: "end_turn",
      usage: {
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedReadTokens: 0,
        cachedWriteTokens: null,
        thoughtTokens: null,
      },
    }),
  ).toEqual({
    stopReason: "end_turn",
    usage: { totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
  });
});

test("Antigravity includes cache reads in input while preserving output and total", () => {
  const usage = {
    totalTokens: 14_323,
    inputTokens: 2181,
    outputTokens: 23,
    cachedInputTokens: 12_119,
    cachedWriteTokens: 0,
    reasoningTokens: 19,
  };
  expect(normalizePromptUsage(usage, "antigravity")).toEqual({ ...usage, inputTokens: 14_300 });
  expect(normalizePromptUsage(usage, "claude")).toEqual(usage);
  expect(normalizePromptUsage(undefined, "antigravity")).toBeUndefined();
});

test("prompt results without native usage omit usage", () => {
  for (const usage of [undefined, null])
    expect(promptResult({ stopReason: "cancelled", usage })).toEqual({
      stopReason: "cancelled",
    });
});

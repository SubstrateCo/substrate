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
  expect(normalizePromptUsage(undefined, "antigravity")).toBeUndefined();
});

test.each(["claude", "codex", "opencode"] as const)(
  "%s reports inclusive input and output without charging twice for cache or reasoning",
  (harness) => {
    const usage = {
      inputTokens: 100,
      cachedInputTokens: 50,
      cachedWriteTokens: 10,
      outputTokens: harness === "opencode" ? 15 : 20,
      ...(harness !== "claude" && { reasoningTokens: 5 }),
      totalTokens: 180,
    };
    expect(normalizePromptUsage(usage, harness)).toEqual({
      ...usage,
      inputTokens: 160,
      outputTokens: 20,
    });
  },
);

test("Antigravity cache writes and reasoning cannot exceed their inclusive counts", () => {
  expect(
    normalizePromptUsage(
      {
        inputTokens: 3,
        cachedInputTokens: 7,
        cachedWriteTokens: 4,
        outputTokens: 2,
        reasoningTokens: 5,
        totalTokens: 12,
      },
      "antigravity",
    ),
  ).toEqual({
    inputTokens: 10,
    cachedInputTokens: 7,
    cachedWriteTokens: 3,
    outputTokens: 2,
    reasoningTokens: 2,
    totalTokens: 12,
  });
});

test("prompt results without native usage omit usage", () => {
  for (const usage of [undefined, null])
    expect(promptResult({ stopReason: "cancelled", usage })).toEqual({
      stopReason: "cancelled",
    });
});

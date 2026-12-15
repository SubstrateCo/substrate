import { promptResult } from "./events.ts";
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

test("prompt results without native usage omit usage", () => {
  for (const usage of [undefined, null])
    expect(promptResult({ stopReason: "cancelled", usage })).toEqual({
      stopReason: "cancelled",
    });
});

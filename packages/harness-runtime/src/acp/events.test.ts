import { normalizePromptUsage, promptResult } from "./events.ts";
import { acpProfiles } from "./profiles.ts";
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
  expect(normalizePromptUsage(usage, acpProfiles.antigravity.usage)).toEqual({
    ...usage,
    inputTokens: 14_300,
  });
  expect(normalizePromptUsage(undefined, acpProfiles.antigravity.usage)).toBeUndefined();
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
    expect(normalizePromptUsage(usage, acpProfiles[harness].usage)).toEqual({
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
      acpProfiles.antigravity.usage,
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

test.each(["claude", "codex", "opencode", "antigravity"] as const)(
  "%s does not invent absent token totals or change the native usage",
  (harness) => {
    const usage = { cachedInputTokens: 7, cachedWriteTokens: 4, reasoningTokens: 5 };
    expect(normalizePromptUsage(usage, acpProfiles[harness].usage)).toEqual(usage);
    expect(usage).toEqual({ cachedInputTokens: 7, cachedWriteTokens: 4, reasoningTokens: 5 });
  },
);

test("prompt results without native usage omit usage", () => {
  for (const usage of [undefined, null])
    expect(promptResult({ stopReason: "cancelled", usage })).toEqual({
      stopReason: "cancelled",
    });
});

test("prompt results preserve resolved per-model usage independently of aggregate counts", () => {
  expect(
    promptResult({
      stopReason: "end_turn",
      usage: { totalTokens: 12, inputTokens: 10, outputTokens: 2 },
      _meta: {
        quota: {
          model_usage: [
            {
              model: "claude-sonnet-5[1m]",
              token_count: {
                totalTokens: 15,
                inputTokens: 10,
                outputTokens: 2,
                cachedWriteTokens: 3,
              },
            },
          ],
        },
      },
    }),
  ).toEqual({
    stopReason: "end_turn",
    usage: {
      totalTokens: 12,
      inputTokens: 10,
      outputTokens: 2,
      model: "claude-sonnet-5[1m]",
      modelUsage: [
        {
          model: "claude-sonnet-5[1m]",
          totalTokens: 15,
          inputTokens: 10,
          outputTokens: 2,
          cachedWriteTokens: 3,
        },
      ],
    },
  });
});

test("multiple model rows are retained without choosing a primary model", () => {
  expect(
    promptResult({
      stopReason: "end_turn",
      _meta: {
        quota: {
          model_usage: [
            { model: "main", token_count: { totalTokens: 20 } },
            { model: "helper", token_count: { totalTokens: 5 } },
          ],
        },
      },
    }),
  ).toEqual({
    stopReason: "end_turn",
    usage: {
      modelUsage: [
        { model: "main", totalTokens: 20 },
        { model: "helper", totalTokens: 5 },
      ],
    },
  });
});

test("malformed model metadata does not discard aggregate usage or valid model rows", () => {
  for (const model_usage of [null, "invalid", [{ model: "", token_count: {} }]]) {
    expect(
      promptResult({
        stopReason: "end_turn",
        usage: { totalTokens: 0, inputTokens: 0, outputTokens: 0 },
        _meta: { quota: { model_usage } },
      }).usage,
    ).toEqual({ totalTokens: 0, inputTokens: 0, outputTokens: 0 });
  }
  expect(
    promptResult({
      stopReason: "end_turn",
      _meta: {
        quota: {
          model_usage: [
            { model: "bad", token_count: { totalTokens: -1 } },
            {
              model: "gpt-model",
              token_count: {
                cachedInputTokens: 0,
                cacheWriteInputTokens: 4,
                reasoningOutputTokens: 2,
              },
            },
          ],
        },
      },
    }).usage,
  ).toEqual({
    model: "gpt-model",
    modelUsage: [
      { model: "gpt-model", cachedInputTokens: 0, cachedWriteTokens: 4, reasoningTokens: 2 },
    ],
  });
});

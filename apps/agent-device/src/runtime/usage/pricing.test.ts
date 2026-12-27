import { modelPrice, parsePrices, selectPrices } from "./pricing.ts";
import { expect, test } from "bun:test";

test("selectPrices retains only the actual matched live keys, without bundled rates", () => {
  const catalog = parsePrices({
    anthropic: {
      models: {
        "claude-sonnet-4.6": { cost: { input: 3, output: 15 } },
        "claude-sonnet-4-6": { cost: { input: 4, output: 20 } },
        "claude-haiku-4-5-20251001": { cost: { input: 1, output: 5 } },
        "claude-unused": { cost: { input: 10, output: 50 } },
      },
    },
    openrouter: {
      models: { "anthropic/claude-sonnet-4-6": { cost: { input: 5, output: 25 } } },
    },
  });
  const selected = selectPrices(catalog, [
    "anthropic/claude-sonnet-4.6",
    "claude-sonnet-4.6-20260201",
    "claude-haiku-4.5-20251001",
    "openrouter/anthropic/claude-sonnet-4-6",
    "openrouter/anthropic/claude-sonnet-4.6",
    "openai/claude-sonnet-4-6",
    "gpt-5.3-codex",
    "default",
    "claude-sonnet-4.6-20260201",
  ]);
  expect([...selected.keys()]).toEqual([
    "anthropic/claude-sonnet-4.6",
    "anthropic/claude-sonnet-4-6",
    "anthropic/claude-haiku-4-5-20251001",
    "openrouter/anthropic/claude-sonnet-4-6",
  ]);
  expect(selected.get("anthropic/claude-sonnet-4-6")).toEqual({ input: 4, output: 20 });
  expect(modelPrice("claude-sonnet-4.6-20260201", selected)).toEqual(
    modelPrice("claude-sonnet-4.6-20260201", catalog),
  );
  expect(selectPrices(catalog, []).size).toBe(0);
  expect(selectPrices(parsePrices({}), ["claude-sonnet-4.6"]).size).toBe(0);
});

test("models.dev parser reads standard USD/M rates and preserves explicit zero", () => {
  const catalog = parsePrices({
    openai: {
      models: {
        "gpt-test": {
          id: "not-the-map-key",
          cost: {
            input: 2,
            output: 10,
            cache_read: 0,
            cache_write: 2.5,
            input_audio: 99,
            context_over_200k: { input: 4, output: 15 },
            tiers: [{ input: 1, output: 5 }],
          },
        },
        "gpt-free": { cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
      },
    },
  });
  expect(catalog.size).toBe(2);
  expect(catalog.get("openai/gpt-test")).toEqual({ input: 2, output: 10, read: 0, write: 2.5 });
  expect(catalog.get("openai/gpt-free")).toEqual({ input: 0, output: 0, read: 0, write: 0 });
  expect(catalog.has("openai/not-the-map-key")).toBe(false);
});

test("models.dev parser rejects malformed entries without rejecting valid siblings", () => {
  for (const raw of [null, undefined, [], 1, "json", { openai: null }, { openai: { models: [] } }])
    expect(parsePrices(raw).size).toBe(0);
  const invalidRates = [-1, Number.NaN, Number.POSITIVE_INFINITY, "1", null, undefined];
  const models = {
    valid: { cost: { input: 1, output: 2 } },
    noCost: {},
    badCache: { cost: { input: 3, output: 4, cache_read: -1, cache_write: "0" } },
    ...Object.fromEntries(
      invalidRates.flatMap((invalid, index) => [
        [`badInput${index}`, { cost: { input: invalid, output: 1 } }],
        [`badOutput${index}`, { cost: { input: 1, output: invalid } }],
      ]),
    ),
  };
  const catalog = parsePrices({ openai: { models }, malformed: { models: null } });
  expect([...catalog]).toEqual([
    ["openai/valid", { input: 1, output: 2 }],
    ["openai/badCache", { input: 3, output: 4 }],
  ]);
});

test("models.dev qualified IDs match the exact provider and full nested model ID", () => {
  const catalog = parsePrices({
    openrouter: { models: { "anthropic/claude-sonnet-5": { cost: { input: 8, output: 40 } } } },
    anthropic: { models: { "claude-sonnet-5": { cost: { input: 3, output: 15 } } } },
    openai: { models: { "claude-sonnet-5": { cost: { input: 20, output: 100 } } } },
  });
  expect(modelPrice("openrouter/anthropic/claude-sonnet-5", catalog)).toEqual({
    input: 8,
    output: 40,
  });
  expect(modelPrice("openai/claude-sonnet-5", catalog)).toEqual({ input: 20, output: 100 });
  expect(modelPrice("claude-sonnet-5", catalog)).toMatchObject({ input: 3, output: 15 });
  for (const id of [
    "other/anthropic/claude-sonnet-5",
    "openrouter/claude-sonnet-5",
    "anthropic/anthropic/claude-sonnet-5",
    "openrouter/anthropic/claude-sonnet-5-fast",
  ])
    expect(modelPrice(id, catalog)).toBeUndefined();
});

test("models.dev bare IDs use only the corresponding first-party provider", () => {
  const catalog = parsePrices({
    openrouter: {
      models: {
        "gpt-new": { cost: { input: 20, output: 100 } },
        "only-router": { cost: { input: 1, output: 2 } },
      },
    },
    openai: { models: { "gpt-new": { cost: { input: 2, output: 10 } } } },
    google: { models: { "gemini-new": { cost: { input: 1, output: 5 } } } },
  });
  expect(modelPrice("gpt-new", catalog)).toEqual({ input: 2, output: 10 });
  expect(modelPrice("gemini-new", catalog)).toEqual({ input: 1, output: 5 });
  expect(modelPrice("only-router", catalog)).toBeUndefined();
  expect(modelPrice("anthropic/gpt-new", catalog)).toBeUndefined();
});

test("models.dev first-party aliases prefer exact then normalized then undated live prices", () => {
  const catalog = parsePrices({
    anthropic: {
      models: {
        "claude-sonnet-4.6-20260101": { cost: { input: 11, output: 55 } },
        "claude-sonnet-4-6-20260101": { cost: { input: 12, output: 60 } },
        "claude-sonnet-4-6": { cost: { input: 13, output: 65 } },
        "claude-haiku-4-5-20251001": { cost: { input: 14, output: 70 } },
      },
    },
    openrouter: {
      models: {
        "anthropic/claude-sonnet-4-6": { cost: { input: 20, output: 100 } },
      },
    },
  });
  expect(modelPrice("anthropic/claude-sonnet-4.6-20260101", catalog)).toMatchObject({
    input: 11,
    output: 55,
  });
  expect(modelPrice("claude-haiku-4.5-20251001", catalog)).toMatchObject({
    input: 14,
    output: 70,
  });
  for (const model of [
    "claude-sonnet-4.6",
    "anthropic/claude-sonnet-4.6",
    "claude-sonnet-4-6-20260201",
    "anthropic/claude-sonnet-4.6-20260201",
  ])
    expect(modelPrice(model, catalog)).toMatchObject({ input: 13, output: 65 });
  expect(modelPrice("openrouter/anthropic/claude-sonnet-4-6", catalog)).toEqual({
    input: 20,
    output: 100,
  });
  for (const model of [
    "openrouter/anthropic/claude-sonnet-4.6",
    "openrouter/anthropic/claude-sonnet-4-6-20260201",
    "openai/claude-sonnet-4.6",
  ])
    expect(modelPrice(model, catalog)).toBeUndefined();
});

test("models.dev missing or invalid rates retain only matching bundled fallback", () => {
  const catalog = parsePrices({
    anthropic: {
      models: {
        "claude-sonnet-5": { cost: { input: 4, output: 20, cache_read: -1 } },
        "claude-haiku-4-5": { cost: { input: -1, output: 0 } },
      },
    },
    openrouter: {
      models: { "anthropic/claude-sonnet-5": { cost: { input: 4, output: 20 } } },
    },
  });
  expect(modelPrice("claude-sonnet-5", catalog)).toEqual({
    input: 4,
    output: 20,
    read: 0.2,
    write: 2.5,
  });
  expect(modelPrice("anthropic/claude-haiku-4-5", catalog)).toEqual({
    input: 1,
    output: 5,
    read: 0.1,
    write: 1.25,
  });
  expect(modelPrice("gpt-5.3-codex", catalog)).toEqual({ input: 1.75, output: 14, read: 0.175 });
  expect(modelPrice("openrouter/anthropic/claude-sonnet-5", catalog)).toEqual({
    input: 4,
    output: 20,
  });
  expect(modelPrice("openai/claude-sonnet-5", catalog)).toBeUndefined();
});

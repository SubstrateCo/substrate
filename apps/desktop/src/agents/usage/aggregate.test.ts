import { aggregateUsage, bucketStarts, usageModelIds } from "./aggregate.ts";
import { parsePrices, selectPrices } from "./pricing.ts";
import { expect, test } from "bun:test";

const now = new Date(2026, 11, 25, 15, 30).getTime();
type Attempt = Parameters<typeof aggregateUsage>[0][number];
const attempt = (usage?: Attempt["usage"], extra: Partial<Attempt> = {}): Attempt => ({
  createdAt: now,
  userAgentId: "agent-1",
  harness: "claude",
  usage,
  ...extra,
});

test("resolved native model replaces default config in aggregation and price selection", () => {
  const model = "openrouter/anthropic/claude-sonnet-5";
  const attempts = [
    attempt({
      model: "default",
      modelUsage: [{ model, inputTokens: 100, outputTokens: 10 }],
    }),
  ];
  const catalog = parsePrices({
    openrouter: { models: { "anthropic/claude-sonnet-5": { cost: { input: 4, output: 20 } } } },
  });
  const ids = usageModelIds(attempts);
  expect(ids).toEqual([model]);
  const selected = selectPrices(catalog, ids);
  expect([...selected.keys()]).toEqual([model]);
  const [row] = aggregateUsage(attempts, 1, now, selected).rows;
  expect(row).toMatchObject({ model, turns: 1, pricedTurns: 1 });
  expect(row!.costUsd).toBeCloseTo(0.0006, 10);
});

test("unresolved defaults including nested IDs never become grouped models or cached prices", () => {
  const catalog = parsePrices({
    openrouter: { models: { "anthropic/default": { cost: { input: 0, output: 0 } } } },
    anthropic: { models: { default: { cost: { input: 0, output: 0 } } } },
  });
  for (const model of ["default", "anthropic/default", "openrouter/anthropic/default"]) {
    for (const usage of [
      { model, inputTokens: 100, outputTokens: 10 },
      { model: "default", modelUsage: [{ model, inputTokens: 100, outputTokens: 10 }] },
    ]) {
      const attempts = [attempt(usage)];
      expect(usageModelIds(attempts)).toEqual([]);
      expect(selectPrices(catalog, [model]).size).toBe(0);
      expect(aggregateUsage(attempts, 1, now, catalog).rows[0]).toMatchObject({
        model: null,
        turns: 1,
        pricedTurns: 0,
      });
    }
  }
});

test("an unresolved native model prevents guessing single-model attribution", () => {
  const attempts = [
    attempt({
      model: "gpt-5.3-codex",
      inputTokens: 200,
      outputTokens: 20,
      modelUsage: [
        { model: "claude-sonnet-5", inputTokens: 100, outputTokens: 10 },
        { model: "default", inputTokens: 100, outputTokens: 10 },
      ],
    }),
  ];
  expect(usageModelIds(attempts)).toEqual(["claude-sonnet-5"]);
  expect(aggregateUsage(attempts, 1, now).rows[0]).toMatchObject({
    model: null,
    turns: 1,
    input: 200,
    output: 20,
    pricedTurns: 0,
  });
});

test("default config with resolved mixed models selects each actual live price only", () => {
  const attempts = [
    attempt({
      model: "default",
      modelUsage: [
        { model: "gpt-5.3-codex", inputTokens: 100, outputTokens: 10 },
        { model: "openrouter/anthropic/claude-sonnet-5", inputTokens: 100, outputTokens: 10 },
      ],
    }),
  ];
  const catalog = parsePrices({
    openai: { models: { "gpt-5.3-codex": { cost: { input: 2, output: 10 } } } },
    openrouter: { models: { "anthropic/claude-sonnet-5": { cost: { input: 4, output: 20 } } } },
  });
  const selected = selectPrices(catalog, usageModelIds(attempts));
  expect([...selected.keys()]).toEqual([
    "openai/gpt-5.3-codex",
    "openrouter/anthropic/claude-sonnet-5",
  ]);
  expect(aggregateUsage(attempts, 1, now, selected).rows[0]).toMatchObject({
    model: "Multiple models",
    turns: 1,
    pricedTurns: 1,
  });
});

test("usageModelIds selects unique actual IDs with the calculation's metadata precedence", () => {
  expect(
    usageModelIds([
      attempt(),
      attempt({ model: "default" }),
      attempt({ model: "gpt-5.3-codex" }),
      attempt({ model: "gpt-5.3-codex", modelUsage: [] }),
      attempt({
        model: "not-selected",
        modelUsage: [
          { model: "claude-sonnet-4.6-20260201" },
          { model: "openrouter/anthropic/claude-sonnet-4-6" },
          { model: "claude-sonnet-4.6-20260201" },
        ],
      }),
      attempt({ model: "also-not-selected", modelUsage: [{ model: "default" }] }),
    ]),
  ).toEqual([
    "gpt-5.3-codex",
    "claude-sonnet-4.6-20260201",
    "openrouter/anthropic/claude-sonnet-4-6",
  ]);
  expect(usageModelIds([])).toEqual([]);
});

test("models.dev catalog overrides bundled prices for aggregate and multi-model costs", () => {
  const catalog = parsePrices({
    openai: {
      models: {
        "gpt-5.3-codex": { cost: { input: 2, output: 8, cache_read: 0.25, cache_write: 3 } },
      },
    },
    anthropic: { models: { "claude-sonnet-5": { cost: { input: 4, output: 20 } } } },
  });
  const [single] = aggregateUsage(
    [
      attempt({
        model: "openai/gpt-5.3-codex",
        inputTokens: 1_000,
        outputTokens: 200,
        cachedInputTokens: 300,
        cachedWriteTokens: 100,
      }),
    ],
    1,
    now,
    catalog,
  ).rows;
  expect(single!.pricedTurns).toBe(1);
  expect(single!.costUsd).toBeCloseTo((600 * 2 + 200 * 8 + 300 * 0.25 + 100 * 3) / 1e6, 10);
  const [multiple] = aggregateUsage(
    [
      attempt({
        modelUsage: [
          { model: "gpt-5.3-codex", inputTokens: 1_000, outputTokens: 100 },
          { model: "claude-sonnet-5", inputTokens: 2_000, outputTokens: 200 },
        ],
      }),
    ],
    1,
    now,
    catalog,
  ).rows;
  expect(multiple).toMatchObject({ model: "Multiple models", turns: 1, pricedTurns: 1 });
  expect(multiple!.costUsd).toBeCloseTo((1_000 * 2 + 100 * 8 + 2_000 * 4 + 200 * 20) / 1e6, 10);
});

test("models.dev missing cache rates never make used cache free", () => {
  const catalog = parsePrices({
    openrouter: { models: { "vendor/model": { cost: { input: 1, output: 5 } } } },
  });
  for (const cache of [{ cachedInputTokens: 10 }, { cachedWriteTokens: 10 }]) {
    const [row] = aggregateUsage(
      [
        attempt({
          model: "openrouter/vendor/model",
          inputTokens: 100,
          outputTokens: 10,
          ...cache,
        }),
      ],
      1,
      now,
      catalog,
    ).rows;
    expect(row).toMatchObject({ pricedTurns: 0, costUsd: 0 });
  }
  const [noCache] = aggregateUsage(
    [
      attempt({
        model: "openrouter/vendor/model",
        inputTokens: 100,
        outputTokens: 10,
      }),
    ],
    1,
    now,
    catalog,
  ).rows;
  expect(noCache!.pricedTurns).toBe(1);
  expect(noCache!.costUsd).toBeCloseTo(0.00015, 10);
});

test("models.dev zero rates price a turn with used cache at zero", () => {
  const catalog = parsePrices({
    openrouter: {
      models: { "vendor/free": { cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 } } },
    },
  });
  const [row] = aggregateUsage(
    [
      attempt({
        model: "openrouter/vendor/free",
        inputTokens: 100,
        outputTokens: 10,
        cachedInputTokens: 20,
        cachedWriteTokens: 30,
      }),
    ],
    1,
    now,
    catalog,
  ).rows;
  expect(row).toMatchObject({ pricedTurns: 1, costUsd: 0 });
});

test("estimates OpenAI standard short-context prices including cache reads and writes", () => {
  for (const [model, expected] of [
    ["gpt-6.3-astra", 2 * 8 + 3 * 40 + 0.4 + 10],
    ["gpt-6.1-terra", 2 * 1 + 3 * 5 + 0.05 + 1.25],
    ["gpt-6-luna", 2 * 0.1 + 3 * 0.5 + 0.01 + 0.125],
    ["gpt-6.1-sol", 2 * 2 + 3 * 10 + 0.1 + 2.5],
  ] as const) {
    const [row] = aggregateUsage(
      [
        attempt({
          model,
          inputTokens: 4_000,
          outputTokens: 3_000,
          cachedInputTokens: 1_000,
          cachedWriteTokens: 1_000,
        }),
      ],
      1,
      now,
    ).rows;
    expect(row!.pricedTurns).toBe(1);
    expect(row!.costUsd).toBeCloseTo(expected / 1_000, 10);
  }
});

test("returns every bucket, including empty current buckets", () => {
  const hourly = aggregateUsage([], 1, now);
  expect(hourly.rows).toEqual([]);
  expect(hourly.buckets).toHaveLength(24);
  expect(hourly.buckets[23]).toBe(new Date(2026, 11, 25, 15).getTime());
  expect(hourly.buckets[0]).toBe(hourly.buckets[23]! - 23 * 3_600_000);
  for (const days of [7, 30, 90] as const) {
    const report = aggregateUsage([], days, now);
    expect(report.buckets).toHaveLength(days);
    expect(report.buckets[days - 1]).toBe(new Date(2026, 11, 25).getTime());
    const first = new Date(2026, 11, 25);
    first.setDate(first.getDate() - days + 1);
    expect(report.buckets[0]).toBe(first.getTime());
  }
});

test("includes the first boundary and now, excludes older and future attempts", () => {
  const start = aggregateUsage([], 7, now).buckets[0]!;
  const report = aggregateUsage(
    [start - 1, start, now, now + 1, Number.NaN].map((createdAt) =>
      attempt(undefined, { createdAt }),
    ),
    7,
    now,
  );
  expect(report.rows.map(({ bucket, turns }) => ({ bucket, turns }))).toEqual([
    { bucket: start, turns: 1 },
    { bucket: new Date(2026, 11, 25).getTime(), turns: 1 },
  ]);
});

test("daily buckets follow local calendar boundaries across a DST transition", () => {
  const report = aggregateUsage([], 7, new Date(2026, 2, 10, 12).getTime());
  expect(report.buckets).toEqual(
    Array.from({ length: 7 }, (_, index) => new Date(2026, 2, 4 + index).getTime()),
  );
});

test("groups by bucket, agent, harness, and model", () => {
  const usage = { model: "gpt-5.3-codex", inputTokens: 100, outputTokens: 10 };
  const report = aggregateUsage(
    [
      attempt(usage),
      attempt(usage),
      attempt(usage, { userAgentId: "agent-2" }),
      attempt(usage, { harness: "codex" }),
      attempt({ ...usage, model: "gpt-5.2" }),
      attempt(usage, { createdAt: now - 3_600_000 }),
    ],
    1,
    now,
  );
  expect(report.rows).toHaveLength(5);
  expect(report.rows.find((row) => row.turns === 2)).toMatchObject({
    userAgentId: "agent-1",
    harness: "claude",
    model: usage.model,
    input: 200,
    output: 20,
    tokens: 220,
    pricedTurns: 2,
  });
});

test("never counts context snapshots as consumed tokens", () => {
  const [row] = aggregateUsage(
    [attempt({ contextUsed: 70_000, contextWindow: 200_000, model: "claude-sonnet-4-6" })],
    1,
    now,
  ).rows;
  expect(row).toMatchObject({
    turns: 1,
    pricedTurns: 0,
    costUsd: 0,
    tokens: null,
    input: null,
    output: null,
    cacheRead: null,
    cacheWrite: null,
    reasoning: null,
  });
});

test("inclusive aggregate counters do not double count cache or reasoning", () => {
  const [row] = aggregateUsage(
    [
      attempt({
        model: "anthropic/claude-sonnet-4-6",
        inputTokens: 1_000,
        outputTokens: 200,
        cachedInputTokens: 500,
        cachedWriteTokens: 100,
        reasoningTokens: 50,
      }),
    ],
    1,
    now,
  ).rows;
  expect(row).toMatchObject({
    input: 1_000,
    output: 200,
    tokens: 1_200,
    cacheRead: 500,
    cacheWrite: 100,
    reasoning: 50,
    pricedTurns: 1,
  });
  expect(row!.costUsd).toBeCloseTo((400 * 3 + 500 * 0.3 + 100 * 3.75 + 200 * 15) / 1e6, 10);
});

test("corrects verified raw aggregate cache counts only at read time", () => {
  const usage = {
    model: "claude-sonnet-5",
    inputTokens: 100,
    outputTokens: 20,
    cachedInputTokens: 500,
    cachedWriteTokens: 10,
    totalTokens: 630,
  };
  const [row] = aggregateUsage([attempt(usage)], 1, now).rows;
  expect(row).toMatchObject({
    input: 610,
    output: 20,
    tokens: 630,
    cacheRead: 500,
    cacheWrite: 10,
    pricedTurns: 1,
  });
  expect(row!.costUsd).toBeCloseTo((100 * 2 + 500 * 0.2 + 10 * 2.5 + 20 * 10) / 1e6, 10);
  expect(usage.inputTokens).toBe(100);
  expect(usage.outputTokens).toBe(20);
});

test("corrects writes and OpenCode reasoning only when the total supports each addition", () => {
  for (const [totalTokens, input, output] of [
    [630, 610, 20],
    [635, 610, 25],
  ]) {
    const [row] = aggregateUsage(
      [
        attempt(
          {
            model: "claude-sonnet-5",
            inputTokens: 100,
            outputTokens: 20,
            cachedInputTokens: 500,
            cachedWriteTokens: 10,
            reasoningTokens: 5,
            totalTokens,
          },
          { harness: "opencode" },
        ),
      ],
      1,
      now,
    ).rows;
    expect(row).toMatchObject({ input, output, tokens: totalTokens, pricedTurns: 1 });
  }
});

test("leaves ambiguous, incomplete and unsupported aggregate cache evidence unchanged", () => {
  const raw = {
    model: "claude-sonnet-5",
    inputTokens: 100,
    outputTokens: 20,
    cachedInputTokens: 500,
  };
  for (const [usage, harness] of [
    [raw, "claude"],
    [raw, null],
    [{ ...raw, totalTokens: 621 }, "claude"],
    [{ ...raw, totalTokens: 620 }, "unknown"],
    [{ ...raw, totalTokens: 620 }, "antigravity"],
    [{ ...raw, totalTokens: 625, reasoningTokens: 5 }, "claude"],
    [
      {
        ...raw,
        cachedInputTokens: 5,
        totalTokens: 125,
        cachedWriteTokens: 0,
        reasoningTokens: 5,
      },
      "opencode",
    ],
    [{ ...raw, cachedInputTokens: 5, totalTokens: 125, reasoningTokens: 5 }, null],
  ] satisfies [NonNullable<Attempt["usage"]>, string | null][]) {
    const [row] = aggregateUsage([attempt(usage, { harness })], 1, now).rows;
    expect(row!.input).toBe(usage.inputTokens);
    expect(row!.output).toBe(usage.outputTokens);
  }
});

test("verified aggregate correction stays separate from nested native model counts", () => {
  for (const harness of ["claude", null]) {
    const native = {
      model: "claude-sonnet-5",
      inputTokens: 100,
      outputTokens: 20,
      cachedInputTokens: 500,
    };
    const usage = { ...native, totalTokens: 620, modelUsage: [native] };
    const [row] = aggregateUsage([attempt(usage, { harness })], 1, now).rows;
    expect(row).toMatchObject({
      input: 600,
      output: 20,
      tokens: 620,
      cacheRead: 500,
      pricedTurns: 1,
    });
    expect(row!.costUsd).toBeCloseTo((100 * 2 + 500 * 0.2 + 20 * 10) / 1e6, 10);
    expect(native.inputTokens).toBe(100);
  }
});

test("exact historical totals support small cache and reasoning-only corrections", () => {
  for (const harness of ["opencode", null]) {
    for (const [usage, expected] of [
      [
        {
          inputTokens: 1_000,
          outputTokens: 20,
          cachedInputTokens: 50,
          cachedWriteTokens: 10,
          reasoningTokens: 5,
          totalTokens: 1_085,
        },
        { input: 1_060, output: 25 },
      ],
      [
        {
          inputTokens: 1_000,
          outputTokens: 20,
          cachedInputTokens: 50,
          cachedWriteTokens: 10,
          reasoningTokens: 5,
          totalTokens: 1_080,
        },
        { input: 1_060, output: 20 },
      ],
      [
        { inputTokens: 1_000, outputTokens: 20, reasoningTokens: 5, totalTokens: 1_025 },
        { input: 1_000, output: 25 },
      ],
      [
        { inputTokens: 1_000, outputTokens: 20, cachedWriteTokens: 10, totalTokens: 1_030 },
        { input: 1_010, output: 20 },
      ],
    ] as const) {
      const [row] = aggregateUsage(
        [attempt({ model: "claude-sonnet-5", ...usage }, { harness })],
        1,
        now,
      ).rows;
      expect(row).toMatchObject({ ...expected, tokens: usage.totalTokens, pricedTurns: 1 });
    }
  }
});

test("inclusive totals, missing counters and invalid counters cannot establish an old format", () => {
  const base = {
    model: "claude-sonnet-5",
    inputTokens: 1_000,
    outputTokens: 20,
    cachedInputTokens: 50,
    cachedWriteTokens: 10,
    reasoningTokens: 5,
    totalTokens: 1_085,
  };
  for (const usage of [
    { ...base, totalTokens: 1_020 },
    { ...base, totalTokens: undefined },
    { ...base, inputTokens: undefined },
    { ...base, outputTokens: undefined },
    { ...base, cachedInputTokens: -1 },
    { ...base, cachedWriteTokens: Number.NaN },
    { ...base, reasoningTokens: Number.POSITIVE_INFINITY },
    { ...base, totalTokens: -1 },
  ]) {
    const [row] = aggregateUsage([attempt(usage, { harness: "opencode" })], 1, now).rows;
    expect(row!.input).toBe(usage.inputTokens ?? null);
    expect(row!.output).toBe(usage.outputTokens ?? null);
  }
});

test("verified raw counters do not give unknown models a price", () => {
  const [row] = aggregateUsage(
    [
      attempt({
        model: "unknown-model",
        inputTokens: 100,
        outputTokens: 20,
        cachedInputTokens: 500,
        totalTokens: 620,
      }),
    ],
    1,
    now,
  ).rows;
  expect(row).toMatchObject({ input: 600, output: 20, tokens: 620, pricedTurns: 0, costUsd: 0 });
});

test("normalizes native per-model counts for each ACP peer exactly once", () => {
  for (const harness of ["claude", "codex", "opencode", "antigravity"]) {
    const [row] = aggregateUsage(
      [
        attempt(
          {
            modelUsage: [
              {
                model: "claude-sonnet-5",
                inputTokens: 100,
                outputTokens: 20,
                cachedInputTokens: 50,
                cachedWriteTokens: 10,
                reasoningTokens: 5,
              },
            ],
          },
          { harness },
        ),
      ],
      1,
      now,
    ).rows;
    expect(row!.input).toBe(harness === "antigravity" ? 150 : 160);
    expect(row!.output).toBe(harness === "opencode" ? 25 : 20);
    expect(row!.tokens).toBe(row!.input! + row!.output!);
  }
});

test("counts mixed-model attempts once and requires complete per-model pricing", () => {
  const report = aggregateUsage(
    [
      attempt({
        model: "claude-opus-4-6",
        inputTokens: 9_000_000,
        outputTokens: 9_000_000,
        modelUsage: [
          { model: "claude-sonnet-5", inputTokens: 1_000, outputTokens: 100 },
          { model: "gpt-5.3-codex", inputTokens: 2_000, outputTokens: 200 },
          { model: "unknown-model", inputTokens: 100, outputTokens: 10 },
        ],
      }),
    ],
    1,
    now,
  );
  expect(report.rows).toHaveLength(1);
  expect(report.rows[0]).toMatchObject({
    model: "Multiple models",
    turns: 1,
    pricedTurns: 0,
    costUsd: 0,
    input: 9_000_000,
    output: 9_000_000,
    tokens: 18_000_000,
  });
  const [priced] = aggregateUsage(
    [
      attempt({
        modelUsage: [
          { model: "claude-sonnet-5", inputTokens: 1_000, outputTokens: 100 },
          { model: "gpt-5.3-codex", inputTokens: 2_000, outputTokens: 200 },
        ],
      }),
    ],
    1,
    now,
  ).rows;
  expect(priced).toMatchObject({
    model: "Multiple models",
    turns: 1,
    pricedTurns: 1,
    tokens: 3_300,
  });
  expect(priced!.costUsd).toBeCloseTo(0.0093);
});

test("repeated model rows add tokens but count the attempt once per model", () => {
  const [row] = aggregateUsage(
    [
      attempt({
        modelUsage: [
          { model: "gemini-4-neon", inputTokens: 100, outputTokens: 10 },
          { model: "gemini-4-neon", inputTokens: 200, outputTokens: 20 },
        ],
      }),
    ],
    1,
    now,
  ).rows;
  expect(row).toMatchObject({ turns: 1, pricedTurns: 1, input: 300, output: 30, tokens: 330 });
  expect(row!.costUsd).toBeCloseTo((300 * 3 + 30 * 15) / 1e6, 10);
});

test("retains known subtotals and exposes attempts with missing totals separately", () => {
  const usage = { model: "claude-sonnet-5", inputTokens: 100, outputTokens: 10 };
  const rows = aggregateUsage([attempt(usage), attempt({ model: usage.model })], 1, now).rows;
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.tokens !== null)).toMatchObject({
    turns: 1,
    pricedTurns: 1,
    input: 100,
    output: 10,
    tokens: 110,
    costUsd: 0.0003,
  });
  expect(rows.find((row) => row.tokens === null)).toMatchObject({
    turns: 1,
    pricedTurns: 0,
    input: null,
    output: null,
    tokens: null,
  });
});

test("canonical aggregate counters override native metadata even for a single model", () => {
  const [row] = aggregateUsage(
    [
      attempt({
        totalTokens: 1_234,
        inputTokens: 1_000,
        outputTokens: 200,
        cachedInputTokens: 300,
        modelUsage: [{ model: "claude-sonnet-5", inputTokens: 100 }],
      }),
    ],
    1,
    now,
  ).rows;
  expect(row).toMatchObject({
    model: "claude-sonnet-5",
    turns: 1,
    pricedTurns: 1,
    input: 1_000,
    output: 200,
    tokens: 1_234,
    cacheRead: 300,
  });
  expect(row!.costUsd).toBeCloseTo((700 * 2 + 300 * 0.2 + 200 * 10) / 1e6, 10);
});

test("partial native breakdowns preserve known counts but do not price the attempt", () => {
  for (const model of ["claude-sonnet-5", "gpt-5.3-codex"]) {
    const [row] = aggregateUsage(
      [
        attempt({
          modelUsage: [
            { model: "claude-sonnet-5", inputTokens: 100, outputTokens: 10 },
            { model, inputTokens: 200 },
          ],
        }),
      ],
      1,
      now,
    ).rows;
    expect(row).toMatchObject({ turns: 1, pricedTurns: 0, input: 300, output: 10, tokens: 310 });
  }
});

test("attempts with totals but different counter coverage stay separate", () => {
  const model = "claude-sonnet-5";
  const rows = aggregateUsage(
    [
      attempt({
        model,
        totalTokens: 100,
        inputTokens: 90,
        outputTokens: 10,
        cachedInputTokens: 30,
      }),
      attempt({ model, totalTokens: 200, inputTokens: 180, outputTokens: 20 }),
    ],
    1,
    now,
  ).rows;
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.cacheRead !== null)).toMatchObject({
    turns: 1,
    tokens: 100,
    input: 90,
    output: 10,
    cacheRead: 30,
    cacheWrite: null,
  });
  expect(rows.find((row) => row.cacheRead === null)).toMatchObject({
    turns: 1,
    tokens: 200,
    input: 180,
    output: 20,
    cacheRead: null,
    cacheWrite: null,
  });
});

test("hour buckets preserve the second occurrence of a repeated fall-back hour", () => {
  const secondHour = new Date("2026-11-01T01:30:15.250-05:00").getTime();
  const date = new Date(secondHour);
  const expected = secondHour - date.getMinutes() * 60_000 - 15_250;
  const buckets = bucketStarts(1, secondHour);
  expect(buckets[23]).toBe(expected);
  expect(buckets[22]).toBe(expected - 3_600_000);
});

test("known zero is distinct from missing or invalid usage", () => {
  const rows = aggregateUsage(
    [
      attempt({ model: "gpt-5.3-codex", inputTokens: 0, outputTokens: 0 }),
      attempt(
        { model: "gpt-5.3-codex", inputTokens: -1, outputTokens: Number.POSITIVE_INFINITY },
        { userAgentId: "invalid" },
      ),
      attempt(undefined, { userAgentId: "missing", harness: null }),
    ],
    1,
    now,
  ).rows;
  expect(rows[0]).toMatchObject({ tokens: 0, input: 0, output: 0, costUsd: 0, pricedTurns: 1 });
  expect(rows[1]).toMatchObject({ tokens: null, input: null, output: null, pricedTurns: 0 });
  expect(rows[2]).toMatchObject({ model: null, harness: null, tokens: null, pricedTurns: 0 });
});

test("does not price unknown model variants, missing breakdowns or impossible cache splits", () => {
  for (const usage of [
    { model: "gpt-5.3-codex-fast", inputTokens: 100, outputTokens: 10 },
    { model: "router/gpt-5.3-codex", inputTokens: 100, outputTokens: 10 },
    { model: "default", inputTokens: 100, outputTokens: 10 },
    { model: "gpt-5.3-codex", totalTokens: 100 },
    { model: "gpt-5.3-codex", inputTokens: 100, outputTokens: 10, cachedWriteTokens: 1 },
    { model: "claude-sonnet-5", inputTokens: 10, outputTokens: 2, cachedInputTokens: 11 },
    { modelUsage: [{ model: "claude-sonnet-5" }, { model: "gpt-5.3-codex" }] },
  ]) {
    const rows = aggregateUsage([attempt(usage)], 1, now).rows;
    expect(rows.map((row) => row.pricedTurns)).toEqual([0]);
  }
});

test("recognizes explicit provider prefixes and dated Claude model IDs", () => {
  const [row] = aggregateUsage(
    [
      attempt({
        model: "anthropic/claude-haiku-4-5-20251001",
        inputTokens: 100,
        outputTokens: 10,
      }),
    ],
    1,
    now,
  ).rows;
  expect(row!.pricedTurns).toBe(1);
  expect(row!.costUsd).toBeCloseTo(0.00015, 10);
});

test("does not guess native counter conventions for an unknown harness", () => {
  const [row] = aggregateUsage(
    [
      attempt(
        {
          modelUsage: [
            {
              model: "claude-sonnet-5",
              totalTokens: 110,
              inputTokens: 100,
              outputTokens: 10,
            },
          ],
        },
        { harness: "future-harness" },
      ),
    ],
    1,
    now,
  ).rows;
  expect(row).toMatchObject({ tokens: 110, input: null, output: null, pricedTurns: 0 });
});

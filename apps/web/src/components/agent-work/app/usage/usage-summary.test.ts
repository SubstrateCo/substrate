import type { UsageRow } from "@substrate/contracts/agent-work/desktop";

import {
  cacheReadShare,
  filterUsage,
  freshInput,
  mergeDeviceUsageReports,
  selectUsageDevices,
  summarizeUsage,
  tokenLabel,
  usageTotals,
} from "./usage-summary";
import { describe, expect, test } from "bun:test";

const row = (overrides: Partial<UsageRow> = {}): UsageRow => ({
  bucket: 1000,
  userAgentId: "research",
  harness: "opencode",
  model: "model-a",
  turns: 2,
  pricedTurns: 1,
  costUsd: 0.2,
  tokens: 120,
  input: 100,
  output: 20,
  cacheRead: 40,
  cacheWrite: 10,
  reasoning: 5,
  ...overrides,
});

describe("usage summary", () => {
  test("keeps model colors when filters remove higher-cost models", () => {
    const report = {
      buckets: [1000],
      rows: [
        row({ model: "model-a", costUsd: 10 }),
        row({ model: "model-b", userAgentId: "writer", costUsd: 1 }),
      ],
    };
    const all = summarizeUsage(report, {});
    const filtered = summarizeUsage(report, {
      agent: { operator: "is", values: ["writer"] },
    });
    expect(filtered.models[0]!.color).toBe(
      all.models.find((model) => model.model === "model-b")!.color,
    );
    expect(new Set(all.models.map((model) => model.color)).size).toBe(2);
  });

  test("keeps session colors as periods change model order and membership", () => {
    let colors = new Map<string, string>();
    const summarize = (rows: UsageRow[]) => {
      const summary = summarizeUsage({ buckets: [1000], rows }, {}, colors);
      colors = summary.modelColors;
      return summary;
    };
    const first = summarize([
      row({ model: "model-a", costUsd: 10 }),
      row({ model: "model-b", costUsd: 1 }),
    ]);
    const next = summarize([
      row({ model: "model-c", costUsd: 20 }),
      row({ model: "model-b", costUsd: 15 }),
    ]);
    summarize([]);
    const returned = summarize([
      row({ model: "model-b", costUsd: 30 }),
      row({ model: "model-a", costUsd: 1 }),
      row({ model: "model-d" }),
      row({ model: "model-e" }),
    ]);
    const colorOf = (models: typeof first.models, name: string) =>
      models.find((model) => model.model === name)!.color;
    expect(colorOf(next.models, "model-b")).toBe(colorOf(first.models, "model-b"));
    expect(colorOf(returned.models, "model-a")).toBe(colorOf(first.models, "model-a"));
    expect(colorOf(returned.models, "model-b")).toBe(colorOf(first.models, "model-b"));
    expect(new Set(colors.values()).size).toBe(5);
  });

  test("combines agent and excluded harness filters before all aggregation", () => {
    const rows = [row(), row({ harness: "codex" }), row({ userAgentId: "writer" })];
    const filters = {
      agent: { operator: "is" as const, values: ["research"] },
      harness: { operator: "is not" as const, values: ["codex"] },
    };
    expect(filterUsage(rows, filters)).toEqual([rows[0]!]);
    const summary = summarizeUsage({ buckets: [1000, 2000], rows }, filters);
    expect(summary.totals.turns).toBe(2);
    expect(summary.models).toHaveLength(1);
    expect(summary.buckets[1]!.models.size).toBe(0);
  });

  test("does not double count cached input or reasoning output", () => {
    const totals = usageTotals([row()]);
    expect(totals.tokens).toBe(120);
    expect(freshInput(totals)).toBe(50);
    expect(cacheReadShare(totals)).toBe(0.4);
    expect(totals.pricedTurns).toBe(1);
    expect(totals.costUsd).toBe(0.2);
  });

  test("matches any selected agent and harness, then intersects both filters", () => {
    const rows = [
      row(),
      row({ userAgentId: "writer", harness: "codex" }),
      row({ userAgentId: "reviewer", harness: "codex" }),
      row({ userAgentId: "writer", harness: null }),
    ];
    const filters = {
      agent: { operator: "is" as const, values: ["research", "writer"] },
      harness: { operator: "is" as const, values: ["opencode", "codex"] },
    };
    expect(filterUsage(rows, filters)).toEqual([rows[0]!, rows[1]!]);
    const summary = summarizeUsage({ buckets: [1000], rows }, filters);
    expect(summary.totals.turns).toBe(4);
    expect(summary.models[0]!.turns).toBe(4);
    expect([...summary.buckets[0]!.models.values()].map((totals) => totals.turns)).toEqual([4]);
  });

  test("excludes every selected agent and harness, including unknown harnesses", () => {
    const rows = [
      row(),
      row({ userAgentId: "writer" }),
      row({ userAgentId: "reviewer", harness: "codex" }),
      row({ userAgentId: "reviewer", harness: null }),
      row({ userAgentId: "reviewer" }),
    ];
    expect(
      filterUsage(rows, {
        agent: { operator: "is not", values: ["research", "writer"] },
        harness: { operator: "is not", values: ["codex", ""] },
      }),
    ).toEqual([rows[4]!]);
  });

  test("unknown token counts stay unavailable and partial totals are identified", () => {
    const unknown = row({ tokens: null, input: null, cacheRead: null });
    expect(tokenLabel(usageTotals([unknown]), "tokens")).toBe("—");
    const partial = usageTotals([row(), unknown]);
    expect(tokenLabel(partial, "tokens")).toBe("≥ 120");
    expect(cacheReadShare(partial)).toBeNull();
    expect(freshInput(partial)).toBeNull();
  });

  test("keeps zero reports distinct from missing counters", () => {
    const totals = usageTotals([row({ tokens: 0, input: 0, cacheRead: 0 })]);
    expect(tokenLabel(totals, "tokens")).toBe("0");
    expect(cacheReadShare(totals)).toBeNull();
  });

  test("merges a model across agents and harnesses but retains unknown models", () => {
    const summary = summarizeUsage(
      {
        buckets: [1000],
        rows: [row(), row({ userAgentId: "writer", harness: "codex" }), row({ model: null })],
      },
      {},
    );
    expect(summary.models.find((model) => model.model === "model-a")?.turns).toBe(4);
    expect(summary.models.find((model) => model.model === "Unknown model")?.turns).toBe(2);
    expect(summary.buckets[0]!.models.size).toBe(2);
  });

  test("merges reports across devices, filters by device, and groups time series by device", () => {
    const merged = mergeDeviceUsageReports([
      {
        deviceId: "dev-mac",
        report: {
          buckets: [1000, 2000],
          rows: [
            row({ bucket: 1000, costUsd: 1.5, turns: 3 }),
            row({ bucket: 2000, costUsd: 0.5 }),
          ],
        },
      },
      {
        deviceId: "dev-vps",
        report: {
          buckets: [2000, 3000],
          rows: [row({ bucket: 2000, model: "model-b", costUsd: 4, turns: 5 })],
        },
      },
    ]);
    expect(merged.buckets).toEqual([1000, 2000, 3000]);

    const deviceNames = new Map([
      ["dev-mac", "Office Mac"],
      ["dev-vps", "Build VPS"],
    ]);
    const byDevice = summarizeUsage(merged, {}, undefined, { groupBy: "device", deviceNames });
    expect(byDevice.totals.turns).toBe(10);
    expect(byDevice.totals.costUsd).toBe(6);
    expect(byDevice.models.map((entry) => [entry.model, entry.costUsd, entry.turns])).toEqual([
      ["Build VPS", 4, 5],
      ["Office Mac", 2, 5],
    ]);
    expect(byDevice.buckets[1]!.models.size).toBe(2);

    const onlyMac = summarizeUsage(
      merged,
      { device: { operator: "is", values: ["dev-mac"] } },
      byDevice.modelColors,
      { groupBy: "device", deviceNames },
    );
    expect(onlyMac.models.map((entry) => entry.model)).toEqual(["Office Mac"]);
    expect(onlyMac.models[0]!.color).toBe(
      byDevice.models.find((entry) => entry.model === "Office Mac")!.color,
    );

    const devices = [
      { deviceId: "dev-mac", name: "Office Mac", online: true },
      { deviceId: "dev-vps", name: "Build VPS", online: true },
    ];
    expect(selectUsageDevices(devices)).toHaveLength(2);
    expect(selectUsageDevices(devices, { operator: "is", values: ["dev-vps"] })).toEqual([
      devices[1]!,
    ]);
    expect(selectUsageDevices(devices, { operator: "is not", values: ["dev-vps"] })).toEqual([
      devices[0]!,
    ]);
  });
});

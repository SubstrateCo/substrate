import type { TurnEventData } from "@substrate/contracts/agent-work";
import type { UsageReport, UsageRow } from "@substrate/contracts/agent-work/desktop";
import { MutableHashMap, Option } from "effect";

import { modelPrice, type PriceCatalog } from "./pricing.ts";

type Usage = NonNullable<TurnEventData["turn_finished"]["usage"]>;
type Attempt = {
  createdAt: number;
  userAgentId: string;
  harness: string | null;
  usage?: Usage;
};

function actualModel(model: string | undefined): string | null {
  return model?.trim() && model.split("/").at(-1)?.trim() !== "default" ? model : null;
}

export function usageModelIds(attempts: readonly Attempt[]): string[] {
  const ids = new Set<string>();
  for (const { usage } of attempts) {
    const models = usage?.modelUsage;
    const candidates = models?.length ? models.map((entry) => entry.model) : [usage?.model];
    for (const candidate of candidates) {
      const model = actualModel(candidate);
      if (model) ids.add(model);
    }
  }
  return [...ids];
}

const fields = ["tokens", "input", "output", "cacheRead", "cacheWrite", "reasoning"] as const;
type Counts = Pick<UsageRow, (typeof fields)[number]>;
const nativeConventions = new Map([
  ["claude", { writesIncluded: false, reasoningIncluded: true }],
  ["codex", { writesIncluded: false, reasoningIncluded: true }],
  ["opencode", { writesIncluded: false, reasoningIncluded: false }],
  ["antigravity", { writesIncluded: true, reasoningIncluded: true }],
]);

function count(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : null;
}

function counts(usage: Usage | undefined, harness: string | null, native: boolean): Counts {
  let input = count(usage?.inputTokens);
  let output = count(usage?.outputTokens);
  const cacheRead = count(usage?.cachedInputTokens);
  const cacheWrite = count(usage?.cachedWriteTokens);
  const reasoning = count(usage?.reasoningTokens);
  // acp/events.ts:104-122 normalizes aggregate prompt usage, but leaves the
  // modelUsage metadata native. ACP peers exclude reads; only agy includes writes.
  if (native) {
    const convention = nativeConventions.get(harness ?? "");
    if (!convention) {
      input = null;
      output = null;
    } else {
      if (input !== null)
        input += (cacheRead ?? 0) + (convention.writesIncluded ? 0 : (cacheWrite ?? 0));
      if (output !== null && !convention.reasoningIncluded) output += reasoning ?? 0;
    }
  }
  // Derive totals from inclusive counts first: native totalTokens can omit cache
  // or reasoning. Context-used/window snapshots are never consumed usage.
  const derived = input !== null && output !== null ? input + output : null;
  const tokens = native
    ? (derived ?? count(usage?.totalTokens))
    : (count(usage?.totalTokens) ?? derived);
  return { tokens, input, output, cacheRead, cacheWrite, reasoning };
}

function aggregateCounts(usage: Usage | undefined, harness: string | null): Counts {
  const values = counts(usage, harness, false);
  const { input, output, cacheRead, cacheWrite, reasoning } = values;
  const total = count(usage?.totalTokens);
  const convention = nativeConventions.get(harness ?? "");
  // Before a578b0358, ACP aggregate usage kept native counters. Antigravity
  // arrived with normalization; modelUsage stays native on its separate path.
  const unsupported = harness !== null && !convention;
  if (unsupported || harness === "antigravity") return values;
  if (input === null || output === null || total === null) return values;
  if (total === input + output) return values;
  const invalidSplit =
    (usage?.cachedInputTokens !== undefined && cacheRead === null) ||
    (usage?.cachedWriteTokens !== undefined && cacheWrite === null) ||
    (usage?.reasoningTokens !== undefined && reasoning === null);
  if (invalidSplit) return values;

  // Require one exact reconciliation of the historical native cache/reasoning
  // splits. Equal alternatives are ambiguous, even when their totals match.
  const cache = (cacheRead ?? 0) + (cacheWrite ?? 0);
  // Local records can lose their harness when the session epoch changes.
  const thoughts = convention?.reasoningIncluded ? 0 : (reasoning ?? 0);
  const missing = total - input - output;
  const cacheOnly = cache > 0 && missing === cache;
  const reasoningOnly = thoughts > 0 && missing === thoughts && cache <= input;
  const hasBoth = cache > 0 && thoughts > 0;
  const both = hasBoth && missing === cache + thoughts;
  if (Number(cacheOnly) + Number(reasoningOnly) + Number(both) !== 1) return values;
  return {
    ...values,
    input: input + (cacheOnly || both ? cache : 0),
    output: output + (reasoningOnly || both ? thoughts : 0),
  };
}

function cost(
  model: string | null,
  usage: Counts,
  catalog: PriceCatalog | undefined,
): number | null {
  const price = modelPrice(model, catalog);
  if (!price || usage.input === null || usage.output === null) return null;
  const reads = usage.cacheRead ?? 0;
  const writes = usage.cacheWrite ?? 0;
  if (
    reads + writes > usage.input ||
    (reads > 0 && price.read === undefined) ||
    (writes > 0 && price.write === undefined)
  )
    return null;
  return (
    ((usage.input - reads - writes) * price.input +
      reads * (price.read ?? 0) +
      writes * (price.write ?? 0) +
      usage.output * price.output) /
    1_000_000
  );
}

export function bucketStarts(days: 1 | 7 | 30 | 90, now: number): number[] {
  const current = new Date(now);
  if (days === 1) {
    // Local setters choose the first occurrence of a repeated fall-back hour.
    const hour =
      now -
      current.getMinutes() * 60_000 -
      current.getSeconds() * 1_000 -
      current.getMilliseconds();
    return Array.from({ length: 24 }, (_, index) => hour - (23 - index) * 3_600_000);
  }
  current.setHours(0, 0, 0, 0);
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(current);
    day.setDate(day.getDate() - (days - 1 - index));
    return day.getTime();
  });
}

function addKnown(left: number | null, right: number | null): number | null {
  return left === null && right === null ? null : (left ?? 0) + (right ?? 0);
}

function attemptUsage(attempt: Attempt, catalog: PriceCatalog | undefined) {
  const usage = attempt.usage;
  const aggregate = aggregateCounts(usage, attempt.harness);
  const models = usage?.modelUsage ?? [];
  const names = new Set(
    models.map((entry) => actualModel(entry.model)).filter((model) => model !== null),
  );
  const unresolved = models.some((entry) => actualModel(entry.model) === null);
  let model = actualModel(usage?.model);
  if (models.length) model = unresolved ? null : models[0]!.model;
  if (names.size > 1) model = "Multiple models";
  if (!models.length) return { model, values: aggregate, price: cost(model, aggregate, catalog) };

  const native = models.map((entry) => counts(entry, attempt.harness, true));
  const values = { ...aggregate };
  for (const field of fields) {
    if (values[field] === null)
      values[field] = native.reduce<number | null>(
        (sum, entry) => addKnown(sum, entry[field]),
        null,
      );
  }
  // Explicit canonical totals win, including when native metadata is partial.
  values.tokens =
    count(usage?.totalTokens) ??
    aggregate.tokens ??
    (values.input !== null && values.output !== null
      ? values.input + values.output
      : values.tokens);
  if (names.size === 1) {
    const complete =
      !unresolved &&
      (aggregate.input !== null || native.every((entry) => entry.input !== null)) &&
      (aggregate.output !== null || native.every((entry) => entry.output !== null));
    return { model, values, price: complete ? cost(model, values, catalog) : null };
  }

  // Mixed-model aggregate counts cannot be priced at any one model's rate.
  // Every native entry must have a priceable breakdown before counting this turn.
  const prices = models.map((entry, index) => cost(entry.model, native[index]!, catalog));
  const price = prices.every((value) => value !== null)
    ? prices.reduce<number>((sum, value) => sum + value, 0)
    : null;
  return { model, values, price };
}

export function aggregateUsage(
  attempts: readonly Attempt[],
  days: 1 | 7 | 30 | 90,
  now: number,
  catalog?: PriceCatalog,
): UsageReport {
  const buckets = bucketStarts(days, now);
  type Group = Pick<UsageRow, "bucket" | "userAgentId" | "harness" | "model">;
  const groups = MutableHashMap.empty<Group & { coverage: boolean[] }, UsageRow>();
  for (const attempt of attempts) {
    if (!Number.isFinite(attempt.createdAt) || attempt.createdAt > now) continue;
    const bucket = buckets.findLast((start) => start <= attempt.createdAt);
    if (bucket === undefined) continue;
    const { model, values, price } = attemptUsage(attempt, catalog);
    const group = { bucket, userAgentId: attempt.userAgentId, harness: attempt.harness, model };
    // Keep different counter coverage separate, so missing categories remain
    // visible without discarding known subtotals in the same display group.
    const key = { ...group, coverage: fields.map((field) => values[field] !== null) };
    const existing = Option.getOrUndefined(MutableHashMap.get(groups, key));
    if (existing) {
      existing.turns++;
      if (price !== null) {
        existing.pricedTurns++;
        existing.costUsd += price;
      }
      for (const field of fields) existing[field] = addKnown(existing[field], values[field]);
    } else
      MutableHashMap.set(groups, key, {
        ...group,
        turns: 1,
        pricedTurns: price === null ? 0 : 1,
        costUsd: price ?? 0,
        ...values,
      });
  }
  return {
    buckets,
    rows: [...MutableHashMap.values(groups)].sort(
      (a, b) =>
        a.bucket - b.bucket ||
        a.userAgentId.localeCompare(b.userAgentId) ||
        (a.harness ?? "").localeCompare(b.harness ?? "") ||
        (a.model ?? "").localeCompare(b.model ?? ""),
    ),
  };
}

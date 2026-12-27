import { skillUsage } from "./skill-usage.ts";
import { z } from "zod";

const counter = z.number().nonnegative().nullish();
const tokenCountsSchema = z.object({
  inputTokens: counter,
  outputTokens: counter,
  cachedInputTokens: counter,
  cachedWriteTokens: counter,
  reasoningTokens: counter,
});
const usageSchema = tokenCountsSchema.extend({
  model: z.string().optional(),
  modelUsage: z.array(tokenCountsSchema.extend({ model: z.string() })).optional(),
});
const turnSchema = z.object({
  ms: counter,
  usage: usageSchema.nullish(),
  attemptUsages: z.array(usageSchema.nullish()).optional(),
  calls: z
    .array(
      z.object({
        tool: z.string(),
        ok: z.boolean(),
        code: z.string().optional(),
        message: z.string().optional(),
        approved: z.boolean().optional(),
        bytes: counter,
        ms: counter,
      }),
    )
    .default([]),
});
const runSchema = z.object({
  model: z.string(),
  scenario: z.string(),
  success: z.boolean(),
  harness: z.string().optional(),
  modelId: z.string().optional(),
  seed: z.number().nullish(),
  repeatIndex: z.number().int().nonnegative().nullish(),
  checks: z
    .array(
      z.object({
        name: z.string(),
        pass: z.boolean(),
        applicable: z.boolean().optional(),
        dimension: z.string().optional(),
        detail: z.string().optional(),
      }),
    )
    .default([]),
  record: z
    .object({
      turns: z.array(turnSchema).default([]),
      error: z.string().optional(),
      fixtureAnchor: z.iso.datetime().optional(),
    })
    .default({ turns: [] }),
  scores: z.record(z.string(), counter).default({}),
  calls: counter,
  errors: counter,
  nativeCalls: counter,
  questions: counter,
  efficiency: counter,
  selfWrites: counter,
  overall: counter,
  seconds: counter,
  error: z.string().optional(),
});
const numeric = (value: number | null | undefined): number | null => value ?? null;
const average = (values: number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

function distribution(values: (number | null)[]) {
  const known = values.filter((value): value is number => value !== null).toSorted((a, b) => a - b);
  return {
    measured: known.length,
    missing: values.length - known.length,
    total: known.length ? known.reduce((sum, value) => sum + value, 0) : null,
    mean: average(known),
    median: known.length
      ? (known[Math.floor((known.length - 1) / 2)]! + known[Math.floor(known.length / 2)]!) / 2
      : null,
    p95: known.length ? known[Math.ceil(known.length * 0.95) - 1]! : null,
  };
}

function normalize(run: z.infer<typeof runSchema>) {
  const record = run.record;
  const turns = record.turns;
  const usages = turns.flatMap((turn) => turn.attemptUsages ?? [turn.usage]);
  const token = (
    key:
      | "inputTokens"
      | "outputTokens"
      | "cachedInputTokens"
      | "cachedWriteTokens"
      | "reasoningTokens",
  ) => {
    if (!turns.length) return { total: null, observed: null, measured: 0, attempts: 0 };
    const values = usages.map((usage) => numeric(usage?.[key]));
    const known = values.filter((entry): entry is number => entry !== null);
    const observed = known.length ? known.reduce((sum, entry) => sum + entry, 0) : null;
    return {
      total: known.length === values.length ? observed : null,
      observed,
      measured: known.length,
      attempts: values.length,
    };
  };
  const checks = run.checks.filter((check) => check.applicable !== false);
  const calls = turns.flatMap((turn) => turn.calls);
  const dimensions: Record<string, number | null> = {};
  for (const [name, score] of Object.entries(run.scores)) dimensions[name] = numeric(score);
  for (const name of new Set(
    checks.flatMap((check) => (check.dimension === undefined ? [] : [check.dimension])),
  )) {
    if (name in dimensions) continue;
    const own = checks.filter((check) => check.dimension === name);
    dimensions[name] = own.filter((check) => check.pass === true).length / own.length;
  }
  const milliseconds = turns.map((turn) => numeric(turn.ms));
  const seconds =
    turns.length && milliseconds.every((entry) => entry !== null)
      ? milliseconds.reduce((sum, entry) => sum + entry!, 0) / 1000
      : numeric(run.seconds);
  return {
    model: run.model,
    harness: run.harness ?? null,
    modelId: run.modelId ?? null,
    scenario: run.scenario,
    success: run.success,
    seed: run.seed ?? null,
    repeatIndex: run.repeatIndex ?? null,
    fixtureDay: run.record.fixtureAnchor?.slice(0, 10) ?? null,
    checks,
    dimensions,
    error: run.error ?? record.error ?? null,
    input: token("inputTokens"),
    output: token("outputTokens"),
    cachedRead: token("cachedInputTokens"),
    cachedWrite: token("cachedWriteTokens"),
    reasoning: token("reasoningTokens"),
    cachePairs: usages.flatMap((usage) => {
      const input = numeric(usage?.inputTokens);
      const cached = numeric(usage?.cachedInputTokens);
      return input === null || cached === null || cached > input ? [] : [{ input, cached }];
    }),
    reportedModels: usages.flatMap((usage) => (usage?.model === undefined ? [] : [usage.model])),
    modelUsage: usages.flatMap((usage) => usage?.modelUsage ?? []),
    seconds,
    calls,
    metrics: {
      calls: numeric(run.calls) ?? (turns.length ? calls.length : null),
      errors: numeric(run.errors),
      nativeCalls: numeric(run.nativeCalls),
      questions: numeric(run.questions),
      efficiency: numeric(run.efficiency),
      selfWrites: numeric(run.selfWrites),
      overall: numeric(run.overall),
      resultBytes:
        turns.length && calls.every((call) => numeric(call.bytes) !== null)
          ? calls.reduce((sum, call) => sum + numeric(call.bytes)!, 0)
          : null,
      toolMilliseconds:
        turns.length && calls.every((call) => numeric(call.ms) !== null)
          ? calls.reduce((sum, call) => sum + numeric(call.ms)!, 0)
          : null,
    },
  };
}
type Run = ReturnType<typeof normalize>;
const metricNames = [
  "calls",
  "errors",
  "nativeCalls",
  "questions",
  "efficiency",
  "selfWrites",
  "overall",
  "resultBytes",
  "toolMilliseconds",
] as const satisfies readonly (keyof Run["metrics"])[];

function grouped<T>(values: T[], key: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const name = key(value);
    const group = groups.get(name) ?? [];
    group.push(value);
    groups.set(name, group);
  }
  return [...groups.entries()];
}
const identity = (run: Run) => ({
  model: run.model,
  harness: run.harness,
  modelId: run.modelId,
  scenario: run.scenario,
  seed: run.seed,
  repeatIndex: run.repeatIndex,
});
const pairKey = (run: Run) =>
  run.seed === null || run.repeatIndex === null
    ? null
    : JSON.stringify([
        run.model,
        run.harness,
        run.modelId,
        run.scenario,
        run.seed,
        run.repeatIndex,
      ]);

function summarize(runs: Run[]) {
  const successes = runs.filter((run) => run.success).length;
  const passRate = runs.length ? successes / runs.length : null;
  const tokens = (key: "input" | "output" | "cachedRead" | "cachedWrite" | "reasoning") => {
    const measured = runs.filter((run) => run[key].total !== null).length;
    const amounts = distribution(runs.map((run) => run[key].total));
    return {
      ...amounts,
      total: measured === runs.length ? amounts.total : null,
      observedTotal: distribution(runs.map((run) => run[key].observed)).total,
      completeRuns: measured,
      runCoverage: runs.length ? measured / runs.length : null,
      measuredAttempts: runs.reduce((sum, run) => sum + run[key].measured, 0),
      attempts: runs.reduce((sum, run) => sum + run[key].attempts, 0),
      perSuccess: successes && measured === runs.length ? amounts.total! / successes : null,
    };
  };
  const input = tokens("input");
  const output = tokens("output");
  const cachePairs = runs.flatMap((run) => run.cachePairs);
  const cacheInput = cachePairs.reduce((sum, pair) => sum + pair.input, 0);
  const cacheReads = cachePairs.reduce((sum, pair) => sum + pair.cached, 0);
  const cacheAttempts = runs.reduce((sum, run) => sum + run.input.attempts, 0);
  const checks = runs.flatMap((run) => run.checks);
  const dimensions = Object.fromEntries(
    [...new Set(runs.flatMap((run) => Object.keys(run.dimensions)))]
      .sort()
      .map((name) => [name, distribution(runs.map((run) => run.dimensions[name] ?? null))]),
  );
  const metrics = Object.fromEntries(
    metricNames.map((key) => [key, distribution(runs.map((run) => run.metrics[key]))]),
  );
  const reliability = grouped(runs, (run) =>
    JSON.stringify([run.model, run.harness, run.modelId, run.scenario, run.seed]),
  ).map(([, group]) => {
    const passes = group.filter((run) => run.success).length;
    const rate = passes / group.length;
    const distinct =
      group.every((run) => run.seed !== null && run.repeatIndex !== null) &&
      new Set(group.map((run) => run.repeatIndex)).size === group.length;
    return {
      model: group[0]!.model,
      harness: group[0]!.harness,
      modelId: group[0]!.modelId,
      scenario: group[0]!.scenario,
      seed: group[0]!.seed,
      runs: group.length,
      passes,
      passRate: rate,
      pass3Estimate: rate ** 3,
      allPassed: group.every((run) => run.success),
      mixed: passes > 0 && passes < group.length,
      distinctRepeats: distinct,
      // Share of all observed, distinct three-repeat combinations that passed.
      observedPass3:
        distinct && group.length >= 3
          ? (passes * (passes - 1) * (passes - 2)) /
            (group.length * (group.length - 1) * (group.length - 2))
          : null,
    };
  });
  return {
    runs: runs.length,
    successes,
    failures: runs.length - successes,
    passRate,
    pass3Estimate: passRate === null ? null : passRate ** 3,
    checks: {
      applicable: checks.length,
      passed: checks.filter((check) => check.pass === true).length,
    },
    reliability,
    fixtureDays: grouped(runs, (run) => run.fixtureDay ?? "unknown").map(([day, own]) => ({
      day,
      runs: own.length,
    })),
    tokens: {
      input,
      output,
      cachedRead: tokens("cachedRead"),
      cachedWrite: tokens("cachedWrite"),
      reasoning: tokens("reasoning"),
      cacheReadRate: {
        weighted: cacheInput > 0 ? cacheReads / cacheInput : null,
        inputTokens: cachePairs.length ? cacheInput : null,
        cachedTokens: cachePairs.length ? cacheReads : null,
        measuredAttempts: cachePairs.length,
        attempts: cacheAttempts,
        coverage: cacheAttempts ? cachePairs.length / cacheAttempts : null,
      },
      perSuccess:
        input.perSuccess === null || output.perSuccess === null
          ? null
          : input.perSuccess + output.perSuccess,
    },
    latencySeconds: distribution(runs.map((run) => run.seconds)),
    metrics,
    dimensions,
    failureDetails: runs.flatMap((run) =>
      run.success
        ? []
        : [
            {
              ...identity(run),
              error: run.error,
              checks: run.checks.flatMap((check) =>
                check.pass
                  ? []
                  : [
                      {
                        name: check.name,
                        dimension: check.dimension,
                        detail: check.detail,
                      },
                    ],
              ),
            },
          ],
    ),
    toolFailures: grouped(
      runs
        .flatMap((run) => run.calls)
        .filter((call) => call.ok === false && call.code !== "APPROVAL_PENDING"),
      (call) => JSON.stringify([call.tool, call.code, call.message]),
    ).map(([, calls]) => ({
      tool: calls[0]!.tool,
      code: calls[0]!.code,
      message: calls[0]!.message,
      count: calls.length,
    })),
    tools: grouped(
      runs.flatMap((run) => run.calls),
      (call) => String(call.tool),
    ).map(([tool, calls]) => ({
      tool,
      calls: calls.length,
      failed: calls.filter((call) => call.ok === false && call.code !== "APPROVAL_PENDING").length,
      pending: calls.filter(
        (call) => call.code === "APPROVAL_PENDING" && call.approved === undefined,
      ).length,
      executed: calls.filter((call) => call.ok === true || call.approved === true).length,
      milliseconds: distribution(calls.map((call) => numeric(call.ms))),
      bytes: distribution(calls.map((call) => numeric(call.bytes))),
    })),
    reportedModels: [...new Set(runs.flatMap((run) => run.reportedModels))].sort(),
    reportedModelUsage: grouped(
      runs.flatMap((run) => run.modelUsage),
      (usage) => usage.model,
    ).map(([model, usages]) => ({
      model,
      observations: usages.length,
      inputTokens: distribution(usages.map((usage) => numeric(usage.inputTokens))),
      outputTokens: distribution(usages.map((usage) => numeric(usage.outputTokens))),
      cachedInputTokens: distribution(usages.map((usage) => numeric(usage.cachedInputTokens))),
      cachedWriteTokens: distribution(usages.map((usage) => numeric(usage.cachedWriteTokens))),
      reasoningTokens: distribution(usages.map((usage) => numeric(usage.reasoningTokens))),
    })),
  };
}

const limitations = [
  "pass3Estimate is p^3 under an independent, identically distributed repeat assumption, not a confidence bound.",
  "Tokens include failed runs. Per-success cost is all-run token spend divided by successes and requires complete usage.",
  "Input tokens already include cache reads and writes; cache tokens are not added again.",
  "Reported per-model usage is separate evidence; it is not added to aggregate usage because counts can overlap or cover different work.",
  "Latency sums recorded turn time, including recovery, not setup or queue time.",
  "Matching IDs do not prove unchanged prompts, policies, fixtures, models, or grading.",
];

export function analyze(runs: unknown[]) {
  const normalized = z.array(runSchema).parse(runs).map(normalize);
  return {
    summary: summarize(normalized),
    byModel: grouped(normalized, (run) =>
      JSON.stringify([run.model, run.harness, run.modelId]),
    ).map(([, own]) => ({
      model: own[0]!.model,
      harness: own[0]!.harness,
      modelId: own[0]!.modelId,
      ...summarize(own),
    })),
    byHarness: grouped(normalized, (run) => run.harness ?? "unknown").map(([harness, own]) => ({
      harness,
      ...summarize(own),
    })),
    byScenario: grouped(normalized, (run) =>
      JSON.stringify([run.model, run.harness, run.modelId, run.scenario]),
    ).map(([, own]) => ({
      model: own[0]!.model,
      harness: own[0]!.harness,
      modelId: own[0]!.modelId,
      scenario: own[0]!.scenario,
      ...summarize(own),
    })),
    skills: skillUsage(runs),
    limitations,
  };
}

export function compareRuns(baseline: unknown[], candidate: unknown[]) {
  const before = z.array(runSchema).parse(baseline).map(normalize);
  const after = z.array(runSchema).parse(candidate).map(normalize);
  const index = (runs: Run[]) =>
    new Map(
      grouped(
        runs.filter((run) => pairKey(run) !== null),
        (run) => pairKey(run)!,
      ),
    );
  const left = index(before);
  const right = index(after);
  const pairs: { baseline: Run; candidate: Run }[] = [];
  for (const [key, group] of left) {
    const matches = right.get(key);
    if (group.length === 1 && matches?.length === 1)
      pairs.push({ baseline: group[0]!, candidate: matches[0]! });
  }
  const delta = (pick: (run: Run) => number | null) =>
    distribution(
      pairs.map((pair) => {
        const one = pick(pair.baseline);
        const two = pick(pair.candidate);
        return one === null || two === null ? null : two - one;
      }),
    );
  return {
    matchedPairs: pairs.length,
    excluded: {
      baseline: before.length - pairs.length,
      candidate: after.length - pairs.length,
      baselineMissingIdentity: before.filter((run) => pairKey(run) === null).length,
      candidateMissingIdentity: after.filter((run) => pairKey(run) === null).length,
      baselineDuplicateKeys: [...left].flatMap(([key, group]) => (group.length > 1 ? [key] : [])),
      candidateDuplicateKeys: [...right].flatMap(([key, group]) => (group.length > 1 ? [key] : [])),
    },
    outcomes: {
      improved: pairs.filter((pair) => !pair.baseline.success && pair.candidate.success).length,
      regressed: pairs.filter((pair) => pair.baseline.success && !pair.candidate.success).length,
      bothPassed: pairs.filter((pair) => pair.baseline.success && pair.candidate.success).length,
      bothFailed: pairs.filter((pair) => !pair.baseline.success && !pair.candidate.success).length,
    },
    baseline: summarize(pairs.map((pair) => pair.baseline)),
    candidate: summarize(pairs.map((pair) => pair.candidate)),
    deltas: {
      passRate: delta((run) => (run.success ? 1 : 0)),
      inputTokens: delta((run) => run.input.total),
      outputTokens: delta((run) => run.output.total),
      cachedInputTokens: delta((run) => run.cachedRead.total),
      cachedWriteTokens: delta((run) => run.cachedWrite.total),
      reasoningTokens: delta((run) => run.reasoning.total),
      latencySeconds: delta((run) => run.seconds),
      ...Object.fromEntries(metricNames.map((key) => [key, delta((run) => run.metrics[key])])),
      dimensions: Object.fromEntries(
        [...new Set([...before, ...after].flatMap((run) => Object.keys(run.dimensions)))]
          .sort()
          .map((name) => [name, delta((run) => run.dimensions[name] ?? null)]),
      ),
    },
    pairs: pairs.map((pair) => ({
      ...identity(pair.candidate),
      baselineSuccess: pair.baseline.success,
      candidateSuccess: pair.candidate.success,
      baselineFixtureDay: pair.baseline.fixtureDay,
      candidateFixtureDay: pair.candidate.fixtureDay,
    })),
    limitations,
  };
}

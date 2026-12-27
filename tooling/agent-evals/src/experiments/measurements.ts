import { skillInvocations } from "./skill-usage.ts";
import type { Database } from "bun:sqlite";
import { z } from "zod";

const counter = z.number().nonnegative().nullish();
const count = z.number().int().nonnegative().nullish();
const tokenCountsSchema = z.object({
  inputTokens: count,
  outputTokens: count,
  cachedInputTokens: count,
  cachedWriteTokens: count,
  reasoningTokens: count,
  totalTokens: count,
});
const usageSchema = tokenCountsSchema.extend({
  contextUsed: count,
  contextWindow: count,
  model: z.string().optional(),
  modelId: z.string().optional(),
  harness: z.string().optional(),
  modelUsage: z.array(tokenCountsSchema.extend({ model: z.string() })).optional(),
});
const ordinal = z.number().int().nonnegative();
const timelineSchema = z.object({
  kind: z.string(),
  atMs: z.number().nonnegative(),
  itemId: z.string().optional(),
  requestId: z.string().optional(),
  invocationIndex: ordinal,
});
const turnSchema = z.object({
  ms: counter,
  startedAtMs: counter,
  turnId: z.string().optional(),
  sessionId: z.string().optional(),
  session: z.string().optional(),
  step: z.string().optional(),
  stepIndex: ordinal.optional(),
  day: ordinal.optional(),
  epoch: ordinal.optional(),
  attempt: ordinal.optional(),
  model: z.string().optional(),
  modelId: z.string().optional(),
  harness: z.string().optional(),
  status: z.string().optional(),
  error: z.string().optional(),
  timeline: z.array(timelineSchema).optional(),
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
        bytes: count,
        ms: counter,
        startedAtMs: counter,
        invocationIndex: ordinal.optional(),
        turnId: z.string().optional(),
        sessionId: z.string().optional(),
        proposalId: z.string().optional(),
      }),
    )
    .default([]),
  nativeItems: z.array(z.unknown()).optional().catch(undefined),
  nativeUpdates: z.array(z.unknown()).optional().catch(undefined),
});
const resultSchema = z.object({
  success: z.boolean(),
  calls: count,
  errors: count,
  rejected: count,
  nativeCalls: count,
  permissionPrompts: count,
  questions: count,
  efficiency: counter,
  inputTokens: count,
  outputTokens: count,
  seconds: counter,
  selfWrites: count,
  overall: counter,
  turns: count,
  minutes: counter,
  index: count,
  error: z.string().optional(),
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
  scores: z.record(z.string(), counter).default({}),
  record: z
    .object({
      fixtureAnchor: z.iso.datetime().optional(),
      model: z.string().optional(),
      modelId: z.string().optional(),
      harness: z.string().optional(),
      error: z.string().optional(),
      turns: z.array(turnSchema).default([]),
    })
    .default({ turns: [] }),
});

export function createMeasurements(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS measurement_results (
      attempt_id TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
      success INTEGER NOT NULL CHECK (success IN (0, 1)),
      calls INTEGER CHECK (calls >= 0), errors INTEGER CHECK (errors >= 0),
      rejected INTEGER CHECK (rejected >= 0), native_calls INTEGER CHECK (native_calls >= 0),
      permission_prompts INTEGER CHECK (permission_prompts >= 0),
      questions INTEGER CHECK (questions >= 0), efficiency REAL CHECK (efficiency >= 0),
      input_tokens INTEGER CHECK (input_tokens >= 0), output_tokens INTEGER CHECK (output_tokens >= 0),
      seconds REAL CHECK (seconds >= 0), self_writes INTEGER CHECK (self_writes >= 0),
      overall REAL CHECK (overall >= 0), turns INTEGER CHECK (turns >= 0),
      minutes REAL CHECK (minutes >= 0), run_index INTEGER CHECK (run_index >= 0),
      error TEXT, record_error TEXT, fixture_anchor TEXT,
      record_model TEXT, record_model_id TEXT, record_harness TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_checks (
      attempt_id TEXT NOT NULL REFERENCES measurement_results(attempt_id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0),
      name TEXT NOT NULL, pass INTEGER NOT NULL CHECK (pass IN (0, 1)),
      applicable INTEGER CHECK (applicable IN (0, 1)), dimension TEXT, detail TEXT,
      PRIMARY KEY (attempt_id, position)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_dimensions (
      attempt_id TEXT NOT NULL REFERENCES measurement_results(attempt_id) ON DELETE CASCADE,
      name TEXT NOT NULL, score REAL CHECK (score >= 0),
      PRIMARY KEY (attempt_id, name)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_turns (
      attempt_id TEXT NOT NULL REFERENCES measurement_results(attempt_id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0),
      ms REAL CHECK (ms >= 0),
      has_attempt_usages INTEGER NOT NULL CHECK (has_attempt_usages IN (0, 1)),
      has_native_items INTEGER NOT NULL CHECK (has_native_items IN (0, 1)),
      has_native_updates INTEGER NOT NULL CHECK (has_native_updates IN (0, 1)),
      started_at_ms REAL CHECK (started_at_ms >= 0), turn_id TEXT, session_id TEXT,
      session TEXT, step TEXT, step_index INTEGER CHECK (step_index >= 0),
      day INTEGER CHECK (day >= 0), epoch INTEGER CHECK (epoch >= 0),
      attempt INTEGER CHECK (attempt >= 0), model TEXT, model_id TEXT, harness TEXT,
      status TEXT, error TEXT,
      has_timeline INTEGER NOT NULL CHECK (has_timeline IN (0, 1)),
      PRIMARY KEY (attempt_id, position)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_invocations (
      attempt_id TEXT NOT NULL, turn_position INTEGER NOT NULL,
      invocation_index INTEGER NOT NULL CHECK (invocation_index >= 0),
      PRIMARY KEY (attempt_id, turn_position, invocation_index),
      FOREIGN KEY (attempt_id, turn_position)
        REFERENCES measurement_turns(attempt_id, position) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_usages (
      attempt_id TEXT NOT NULL, turn_position INTEGER NOT NULL,
      invocation_index INTEGER NOT NULL CHECK (invocation_index >= 0),
      input_tokens INTEGER CHECK (input_tokens >= 0),
      output_tokens INTEGER CHECK (output_tokens >= 0),
      cached_input_tokens INTEGER CHECK (cached_input_tokens >= 0),
      cached_write_tokens INTEGER CHECK (cached_write_tokens >= 0),
      reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0),
      total_tokens INTEGER CHECK (total_tokens >= 0),
      context_used INTEGER CHECK (context_used >= 0),
      context_window INTEGER CHECK (context_window >= 0),
      model TEXT, model_id TEXT, harness TEXT,
      has_model_usage INTEGER NOT NULL CHECK (has_model_usage IN (0, 1)),
      PRIMARY KEY (attempt_id, turn_position, invocation_index),
      FOREIGN KEY (attempt_id, turn_position, invocation_index)
        REFERENCES measurement_invocations(attempt_id, turn_position, invocation_index) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_model_usages (
      attempt_id TEXT NOT NULL, turn_position INTEGER NOT NULL, invocation_index INTEGER NOT NULL,
      position INTEGER NOT NULL CHECK (position >= 0), model TEXT NOT NULL,
      input_tokens INTEGER CHECK (input_tokens >= 0),
      output_tokens INTEGER CHECK (output_tokens >= 0),
      cached_input_tokens INTEGER CHECK (cached_input_tokens >= 0),
      cached_write_tokens INTEGER CHECK (cached_write_tokens >= 0),
      reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0),
      total_tokens INTEGER CHECK (total_tokens >= 0),
      PRIMARY KEY (attempt_id, turn_position, invocation_index, position),
      FOREIGN KEY (attempt_id, turn_position, invocation_index)
        REFERENCES measurement_usages(attempt_id, turn_position, invocation_index) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_tool_calls (
      attempt_id TEXT NOT NULL, turn_position INTEGER NOT NULL,
      position INTEGER NOT NULL CHECK (position >= 0),
      tool TEXT NOT NULL, ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
      code TEXT, message TEXT, approved INTEGER CHECK (approved IN (0, 1)),
      bytes INTEGER CHECK (bytes >= 0), ms REAL CHECK (ms >= 0),
      started_at_ms REAL CHECK (started_at_ms >= 0),
      invocation_index INTEGER, turn_id TEXT, session_id TEXT, proposal_id TEXT,
      PRIMARY KEY (attempt_id, turn_position, position),
      FOREIGN KEY (attempt_id, turn_position)
        REFERENCES measurement_turns(attempt_id, position) ON DELETE CASCADE,
      FOREIGN KEY (attempt_id, turn_position, invocation_index)
        REFERENCES measurement_invocations(attempt_id, turn_position, invocation_index)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_events (
      attempt_id TEXT NOT NULL, turn_position INTEGER NOT NULL,
      position INTEGER NOT NULL CHECK (position >= 0),
      kind TEXT NOT NULL, at_ms REAL NOT NULL CHECK (at_ms >= 0),
      item_id TEXT, request_id TEXT, invocation_index INTEGER NOT NULL,
      PRIMARY KEY (attempt_id, turn_position, position),
      FOREIGN KEY (attempt_id, turn_position)
        REFERENCES measurement_turns(attempt_id, position) ON DELETE CASCADE,
      FOREIGN KEY (attempt_id, turn_position, invocation_index)
        REFERENCES measurement_invocations(attempt_id, turn_position, invocation_index)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measurement_skills (
      attempt_id TEXT NOT NULL, turn_position INTEGER NOT NULL,
      position INTEGER NOT NULL CHECK (position >= 0),
      item_id TEXT NOT NULL CHECK (length(item_id) > 0),
      skill TEXT NOT NULL CHECK (length(skill) > 0), status TEXT,
      started_at_ms REAL CHECK (started_at_ms >= 0), invocation_index INTEGER,
      PRIMARY KEY (attempt_id, turn_position, position),
      UNIQUE (attempt_id, turn_position, item_id),
      FOREIGN KEY (attempt_id, turn_position)
        REFERENCES measurement_turns(attempt_id, position) ON DELETE CASCADE,
      FOREIGN KEY (attempt_id, turn_position, invocation_index)
        REFERENCES measurement_invocations(attempt_id, turn_position, invocation_index)
    ) STRICT;
  `);
}

// Worker results enter the relational store through this parsing boundary.
// oxlint-disable-next-line deslop/no-unknown-parameters
export function writeMeasurements(db: Database, attemptId: string, result: unknown): void {
  const run = resultSchema.parse(result);
  db.query(`INSERT INTO measurement_results VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
  )`).run(
    attemptId,
    Number(run.success),
    run.calls ?? null,
    run.errors ?? null,
    run.rejected ?? null,
    run.nativeCalls ?? null,
    run.permissionPrompts ?? null,
    run.questions ?? null,
    run.efficiency ?? null,
    run.inputTokens ?? null,
    run.outputTokens ?? null,
    run.seconds ?? null,
    run.selfWrites ?? null,
    run.overall ?? null,
    run.turns ?? null,
    run.minutes ?? null,
    run.index ?? null,
    run.error ?? null,
    run.record.error ?? null,
    run.record.fixtureAnchor ?? null,
    run.record.model ?? null,
    run.record.modelId ?? null,
    run.record.harness ?? null,
  );
  const check = db.query("INSERT INTO measurement_checks VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (const [position, value] of run.checks.entries())
    check.run(
      attemptId,
      position,
      value.name,
      Number(value.pass),
      value.applicable === undefined ? null : Number(value.applicable),
      value.dimension ?? null,
      value.detail ?? null,
    );
  const dimension = db.query("INSERT INTO measurement_dimensions VALUES (?, ?, ?)");
  for (const [name, score] of Object.entries(run.scores))
    dimension.run(attemptId, name, score ?? null);
  const turn = db.query(`INSERT INTO measurement_turns VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
  )`);
  const invocation = db.query("INSERT INTO measurement_invocations VALUES (?, ?, ?)");
  const usage = db.query(`INSERT INTO measurement_usages VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
  )`);
  const modelUsage = db.query(`INSERT INTO measurement_model_usages VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
  )`);
  const call = db.query(`INSERT INTO measurement_tool_calls VALUES (
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
  )`);
  const event = db.query("INSERT INTO measurement_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const skill = db.query("INSERT INTO measurement_skills VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const [position, value] of run.record.turns.entries()) {
    turn.run(
      attemptId,
      position,
      value.ms ?? null,
      Number(value.attemptUsages !== undefined),
      Number(value.nativeItems !== undefined),
      Number(value.nativeUpdates !== undefined),
      value.startedAtMs ?? null,
      value.turnId ?? null,
      value.sessionId ?? null,
      value.session ?? null,
      value.step ?? null,
      value.stepIndex ?? null,
      value.day ?? null,
      value.epoch ?? null,
      value.attempt ?? null,
      value.model ?? null,
      value.modelId ?? null,
      value.harness ?? null,
      value.status ?? null,
      value.error ?? null,
      Number(value.timeline !== undefined),
    );
    const metadataSchema = z.object({
      itemId: z.string().optional(),
      startedAtMs: counter,
      invocationIndex: ordinal.optional(),
    });
    const metadata = [...(value.nativeItems ?? []), ...(value.nativeUpdates ?? [])].flatMap(
      (item) => {
        const parsed = metadataSchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      },
    );
    const skillItems = skillInvocations(value).map((skill) => {
      const own = metadata.filter((item) => item.itemId === skill.itemId);
      return {
        ...skill,
        startedAtMs: own.find((item) => item.startedAtMs != null)?.startedAtMs,
        invocationIndex: own.find((item) => item.invocationIndex !== undefined)?.invocationIndex,
      };
    });
    const usages = value.attemptUsages ?? [value.usage];
    const indices = new Set([
      ...usages.map((_, index) => index),
      ...value.calls.flatMap((call) =>
        call.invocationIndex === undefined ? [] : [call.invocationIndex],
      ),
      ...(value.timeline ?? []).map((event) => event.invocationIndex),
      ...skillItems.flatMap((skill) =>
        skill.invocationIndex === undefined ? [] : [skill.invocationIndex],
      ),
    ]);
    for (const index of indices) invocation.run(attemptId, position, index);
    for (const [index, own] of usages.entries()) {
      usage.run(
        attemptId,
        position,
        index,
        own?.inputTokens ?? null,
        own?.outputTokens ?? null,
        own?.cachedInputTokens ?? null,
        own?.cachedWriteTokens ?? null,
        own?.reasoningTokens ?? null,
        own?.totalTokens ?? null,
        own?.contextUsed ?? null,
        own?.contextWindow ?? null,
        own?.model ?? null,
        own?.modelId ?? null,
        own?.harness ?? null,
        Number(own?.modelUsage !== undefined),
      );
      for (const [modelIndex, model] of (own?.modelUsage ?? []).entries())
        modelUsage.run(
          attemptId,
          position,
          index,
          modelIndex,
          model.model,
          model.inputTokens ?? null,
          model.outputTokens ?? null,
          model.cachedInputTokens ?? null,
          model.cachedWriteTokens ?? null,
          model.reasoningTokens ?? null,
          model.totalTokens ?? null,
        );
    }
    for (const [index, own] of value.calls.entries())
      call.run(
        attemptId,
        position,
        index,
        own.tool,
        Number(own.ok),
        own.code ?? null,
        own.message ?? null,
        own.approved === undefined ? null : Number(own.approved),
        own.bytes ?? null,
        own.ms ?? null,
        own.startedAtMs ?? null,
        own.invocationIndex ?? null,
        own.turnId ?? null,
        own.sessionId ?? null,
        own.proposalId ?? null,
      );
    for (const [index, own] of (value.timeline ?? []).entries())
      event.run(
        attemptId,
        position,
        index,
        own.kind,
        own.atMs,
        own.itemId ?? null,
        own.requestId ?? null,
        own.invocationIndex,
      );
    for (const [index, own] of skillItems.entries())
      skill.run(
        attemptId,
        position,
        index,
        own.itemId,
        own.skill,
        own.status ?? null,
        own.startedAtMs ?? null,
        own.invocationIndex ?? null,
      );
  }
}

interface ResultRow {
  success: number;
  calls: number | null;
  errors: number | null;
  rejected: number | null;
  nativeCalls: number | null;
  permissionPrompts: number | null;
  questions: number | null;
  efficiency: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  seconds: number | null;
  selfWrites: number | null;
  overall: number | null;
  turns: number | null;
  minutes: number | null;
  index: number | null;
  error: string | null;
  recordError: string | null;
  fixtureAnchor: string | null;
  recordModel: string | null;
  recordModelId: string | null;
  recordHarness: string | null;
}
interface TurnRow {
  position: number;
  ms: number | null;
  hasAttemptUsages: number;
  hasNativeItems: number;
  hasNativeUpdates: number;
  startedAtMs: number | null;
  turnId: string | null;
  sessionId: string | null;
  session: string | null;
  step: string | null;
  stepIndex: number | null;
  day: number | null;
  epoch: number | null;
  attempt: number | null;
  model: string | null;
  modelId: string | null;
  harness: string | null;
  status: string | null;
  error: string | null;
  hasTimeline: number;
}
interface UsageRow {
  turnPosition: number;
  invocationIndex: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cachedWriteTokens: number | null;
  reasoningTokens: number | null;
  model: string | null;
  modelId: string | null;
  harness: string | null;
  totalTokens: number | null;
  contextUsed: number | null;
  contextWindow: number | null;
  hasModelUsage: number;
}
interface ModelUsageRow {
  turnPosition: number;
  invocationIndex: number;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cachedWriteTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
}
interface CallRow {
  turnPosition: number;
  tool: string;
  ok: number;
  code: string | null;
  message: string | null;
  approved: number | null;
  bytes: number | null;
  ms: number | null;
  startedAtMs: number | null;
  invocationIndex: number | null;
  turnId: string | null;
  sessionId: string | null;
  proposalId: string | null;
}
interface SkillRow {
  turnPosition: number;
  itemId: string;
  skill: string;
  status: string | null;
  startedAtMs: number | null;
  invocationIndex: number | null;
}
interface EventRow {
  turnPosition: number;
  kind: string;
  atMs: number;
  itemId: string | null;
  requestId: string | null;
  invocationIndex: number;
}

// The store supplies trial identity and exposes the combined graded analytics object.
// oxlint-disable-next-line deslop/no-unsafe-dictionary-type
export function readMeasurements(db: Database, attemptId: string): Record<string, unknown> {
  const row = db
    .query<ResultRow, [string]>(`SELECT
    success, calls, errors, rejected, native_calls AS nativeCalls,
    permission_prompts AS permissionPrompts, questions, efficiency,
    input_tokens AS inputTokens, output_tokens AS outputTokens, seconds,
    self_writes AS selfWrites, overall, turns, minutes, run_index AS 'index',
    error, record_error AS recordError, fixture_anchor AS fixtureAnchor,
    record_model AS recordModel, record_model_id AS recordModelId, record_harness AS recordHarness
    FROM measurement_results WHERE attempt_id = ?`)
    .get(attemptId);
  if (!row) throw new Error(`No measurements for attempt ${attemptId}.`);
  const {
    recordError,
    fixtureAnchor,
    error,
    recordModel,
    recordModelId,
    recordHarness,
    ...metrics
  } = row;
  const checks = db
    .query<
      {
        name: string;
        pass: number;
        applicable: number | null;
        dimension: string | null;
        detail: string | null;
      },
      [string]
    >(`SELECT name, pass, applicable, dimension, detail FROM measurement_checks
    WHERE attempt_id = ? ORDER BY position`)
    .all(attemptId)
    .map((value) => ({
      name: value.name,
      pass: Boolean(value.pass),
      applicable: value.applicable === null ? undefined : Boolean(value.applicable),
      dimension: value.dimension ?? undefined,
      detail: value.detail ?? undefined,
    }));
  const scores = Object.fromEntries(
    db
      .query<{ name: string; score: number | null }, [string]>(
        "SELECT name, score FROM measurement_dimensions WHERE attempt_id = ? ORDER BY name",
      )
      .all(attemptId)
      .map((value) => [value.name, value.score]),
  );
  const usages = db
    .query<UsageRow, [string]>(`SELECT turn_position AS turnPosition,
    invocation_index AS invocationIndex,
    input_tokens AS inputTokens, output_tokens AS outputTokens,
    cached_input_tokens AS cachedInputTokens, cached_write_tokens AS cachedWriteTokens,
    reasoning_tokens AS reasoningTokens, total_tokens AS totalTokens,
    context_used AS contextUsed, context_window AS contextWindow,
    model, model_id AS modelId, harness, has_model_usage AS hasModelUsage FROM measurement_usages
    WHERE attempt_id = ? ORDER BY turn_position, invocation_index`)
    .all(attemptId);
  const modelUsages = db
    .query<ModelUsageRow, [string]>(`SELECT turn_position AS turnPosition,
    invocation_index AS invocationIndex, model, input_tokens AS inputTokens,
    output_tokens AS outputTokens, cached_input_tokens AS cachedInputTokens,
    cached_write_tokens AS cachedWriteTokens, reasoning_tokens AS reasoningTokens,
    total_tokens AS totalTokens FROM measurement_model_usages
    WHERE attempt_id = ? ORDER BY turn_position, invocation_index, position`)
    .all(attemptId);
  const calls = db
    .query<CallRow, [string]>(`SELECT turn_position AS turnPosition,
    tool, ok, code, message, approved, bytes, ms, started_at_ms AS startedAtMs,
    invocation_index AS invocationIndex, turn_id AS turnId, session_id AS sessionId,
    proposal_id AS proposalId FROM measurement_tool_calls
    WHERE attempt_id = ? ORDER BY turn_position, position`)
    .all(attemptId);
  const skills = db
    .query<SkillRow, [string]>(`SELECT turn_position AS turnPosition,
    item_id AS itemId, skill, status, started_at_ms AS startedAtMs,
    invocation_index AS invocationIndex FROM measurement_skills
    WHERE attempt_id = ? ORDER BY turn_position, position`)
    .all(attemptId);
  const events = db
    .query<EventRow, [string]>(`SELECT turn_position AS turnPosition,
    kind, at_ms AS atMs, item_id AS itemId, request_id AS requestId,
    invocation_index AS invocationIndex FROM measurement_events
    WHERE attempt_id = ? ORDER BY turn_position, position`)
    .all(attemptId);
  const turns = db
    .query<TurnRow, [string]>(`SELECT position, ms,
    has_attempt_usages AS hasAttemptUsages, has_native_items AS hasNativeItems,
    has_native_updates AS hasNativeUpdates, started_at_ms AS startedAtMs,
    turn_id AS turnId, session_id AS sessionId, session, step, step_index AS stepIndex,
    day, epoch, attempt, model, model_id AS modelId, harness, status, error,
    has_timeline AS hasTimeline FROM measurement_turns
    WHERE attempt_id = ? ORDER BY position`)
    .all(attemptId)
    .map((turn) => {
      const ownUsages = usages.filter((usage) => usage.turnPosition === turn.position);
      const usageValue = ({
        turnPosition,
        invocationIndex,
        hasModelUsage,
        model,
        modelId,
        harness,
        ...value
      }: UsageRow) => ({
        ...value,
        model: model ?? undefined,
        modelId: modelId ?? undefined,
        harness: harness ?? undefined,
        modelUsage: hasModelUsage
          ? modelUsages
              .filter(
                (model) =>
                  model.turnPosition === turnPosition && model.invocationIndex === invocationIndex,
              )
              .map(({ turnPosition: _turn, invocationIndex: _invocation, ...model }) => model)
          : undefined,
      });
      const items = skills
        .filter((skill) => skill.turnPosition === turn.position)
        .map((skill) => ({
          itemId: skill.itemId,
          type: "tool",
          title: `Use skill · ${skill.skill}`,
          status: skill.status ?? undefined,
          startedAtMs: skill.startedAtMs ?? undefined,
          invocationIndex: skill.invocationIndex ?? undefined,
        }));
      const updates = turn.hasNativeItems ? [] : items;
      return {
        ms: turn.ms,
        startedAtMs: turn.startedAtMs ?? undefined,
        turnId: turn.turnId ?? undefined,
        sessionId: turn.sessionId ?? undefined,
        session: turn.session ?? undefined,
        step: turn.step ?? undefined,
        stepIndex: turn.stepIndex ?? undefined,
        day: turn.day ?? undefined,
        epoch: turn.epoch ?? undefined,
        attempt: turn.attempt ?? undefined,
        model: turn.model ?? undefined,
        modelId: turn.modelId ?? undefined,
        harness: turn.harness ?? undefined,
        status: turn.status ?? undefined,
        error: turn.error ?? undefined,
        timeline: turn.hasTimeline
          ? events
              .filter((event) => event.turnPosition === turn.position)
              .map(({ turnPosition: _turn, itemId, requestId, ...value }) => ({
                ...value,
                itemId: itemId ?? undefined,
                requestId: requestId ?? undefined,
              }))
          : undefined,
        usage: turn.hasAttemptUsages ? undefined : ownUsages.map(usageValue)[0],
        attemptUsages: turn.hasAttemptUsages ? ownUsages.map(usageValue) : undefined,
        calls: calls
          .filter((call) => call.turnPosition === turn.position)
          .map((call) => ({
            tool: call.tool,
            ok: Boolean(call.ok),
            code: call.code ?? undefined,
            message: call.message ?? undefined,
            approved: call.approved === null ? undefined : Boolean(call.approved),
            bytes: call.bytes,
            ms: call.ms,
            startedAtMs: call.startedAtMs ?? undefined,
            invocationIndex: call.invocationIndex ?? undefined,
            turnId: call.turnId ?? undefined,
            sessionId: call.sessionId ?? undefined,
            proposalId: call.proposalId ?? undefined,
          })),
        nativeItems: turn.hasNativeItems ? items : undefined,
        nativeUpdates: turn.hasNativeUpdates ? updates : undefined,
      };
    });
  // oxlint-disable-next-line deslop/no-known-value-widening
  return {
    ...metrics,
    success: Boolean(row.success),
    error: error ?? undefined,
    checks,
    scores,
    record: {
      error: recordError ?? undefined,
      fixtureAnchor: fixtureAnchor ?? undefined,
      model: recordModel ?? undefined,
      modelId: recordModelId ?? undefined,
      harness: recordHarness ?? undefined,
      turns,
    },
  };
}

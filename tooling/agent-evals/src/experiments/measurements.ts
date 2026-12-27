import { insertRow } from "./insert.ts";
import {
  measurementResults,
  measurementChecks,
  measurementDimensions,
  measurementTurns,
  measurementInvocations,
  measurementUsages,
  measurementModelUsages,
  measurementToolCalls,
  measurementEvents,
  measurementSkills,
} from "./schema/index.ts";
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

// Worker results enter the relational store through this parsing boundary.
// oxlint-disable-next-line deslop/no-unknown-parameters
export function writeMeasurements(db: Database, attemptId: string, result: unknown): void {
  const run = resultSchema.parse(result);
  insertRow(db, measurementResults, {
    attempt_id: attemptId,
    success: Number(run.success),
    calls: run.calls ?? null,
    errors: run.errors ?? null,
    rejected: run.rejected ?? null,
    native_calls: run.nativeCalls ?? null,
    permission_prompts: run.permissionPrompts ?? null,
    questions: run.questions ?? null,
    efficiency: run.efficiency ?? null,
    input_tokens: run.inputTokens ?? null,
    output_tokens: run.outputTokens ?? null,
    seconds: run.seconds ?? null,
    self_writes: run.selfWrites ?? null,
    overall: run.overall ?? null,
    turns: run.turns ?? null,
    minutes: run.minutes ?? null,
    run_index: run.index ?? null,
    error: run.error ?? null,
    record_error: run.record.error ?? null,
    fixture_anchor: run.record.fixtureAnchor ?? null,
    record_model: run.record.model ?? null,
    record_model_id: run.record.modelId ?? null,
    record_harness: run.record.harness ?? null,
  });
  for (const [position, value] of run.checks.entries())
    insertRow(db, measurementChecks, {
      attempt_id: attemptId,
      position,
      name: value.name,
      pass: Number(value.pass),
      applicable: value.applicable === undefined ? null : Number(value.applicable),
      dimension: value.dimension ?? null,
      detail: value.detail ?? null,
    });
  for (const [name, score] of Object.entries(run.scores))
    insertRow(db, measurementDimensions, { attempt_id: attemptId, name, score: score ?? null });
  for (const [position, value] of run.record.turns.entries()) {
    insertRow(db, measurementTurns, {
      attempt_id: attemptId,
      position,
      ms: value.ms ?? null,
      has_attempt_usages: Number(value.attemptUsages !== undefined),
      has_native_items: Number(value.nativeItems !== undefined),
      has_native_updates: Number(value.nativeUpdates !== undefined),
      started_at_ms: value.startedAtMs ?? null,
      turn_id: value.turnId ?? null,
      session_id: value.sessionId ?? null,
      session: value.session ?? null,
      step: value.step ?? null,
      step_index: value.stepIndex ?? null,
      day: value.day ?? null,
      epoch: value.epoch ?? null,
      attempt: value.attempt ?? null,
      model: value.model ?? null,
      model_id: value.modelId ?? null,
      harness: value.harness ?? null,
      status: value.status ?? null,
      error: value.error ?? null,
      has_timeline: Number(value.timeline !== undefined),
    });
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
    for (const index of indices)
      insertRow(db, measurementInvocations, {
        attempt_id: attemptId,
        turn_position: position,
        invocation_index: index,
      });
    for (const [index, own] of usages.entries()) {
      insertRow(db, measurementUsages, {
        attempt_id: attemptId,
        turn_position: position,
        invocation_index: index,
        input_tokens: own?.inputTokens ?? null,
        output_tokens: own?.outputTokens ?? null,
        cached_input_tokens: own?.cachedInputTokens ?? null,
        cached_write_tokens: own?.cachedWriteTokens ?? null,
        reasoning_tokens: own?.reasoningTokens ?? null,
        total_tokens: own?.totalTokens ?? null,
        context_used: own?.contextUsed ?? null,
        context_window: own?.contextWindow ?? null,
        model: own?.model ?? null,
        model_id: own?.modelId ?? null,
        harness: own?.harness ?? null,
        has_model_usage: Number(own?.modelUsage !== undefined),
      });
      for (const [modelIndex, model] of (own?.modelUsage ?? []).entries())
        insertRow(db, measurementModelUsages, {
          attempt_id: attemptId,
          turn_position: position,
          invocation_index: index,
          position: modelIndex,
          model: model.model,
          input_tokens: model.inputTokens ?? null,
          output_tokens: model.outputTokens ?? null,
          cached_input_tokens: model.cachedInputTokens ?? null,
          cached_write_tokens: model.cachedWriteTokens ?? null,
          reasoning_tokens: model.reasoningTokens ?? null,
          total_tokens: model.totalTokens ?? null,
        });
    }
    for (const [index, own] of value.calls.entries())
      insertRow(db, measurementToolCalls, {
        attempt_id: attemptId,
        turn_position: position,
        position: index,
        tool: own.tool,
        ok: Number(own.ok),
        code: own.code ?? null,
        message: own.message ?? null,
        approved: own.approved === undefined ? null : Number(own.approved),
        bytes: own.bytes ?? null,
        ms: own.ms ?? null,
        started_at_ms: own.startedAtMs ?? null,
        invocation_index: own.invocationIndex ?? null,
        turn_id: own.turnId ?? null,
        session_id: own.sessionId ?? null,
        proposal_id: own.proposalId ?? null,
      });
    for (const [index, own] of (value.timeline ?? []).entries())
      insertRow(db, measurementEvents, {
        attempt_id: attemptId,
        turn_position: position,
        position: index,
        kind: own.kind,
        at_ms: own.atMs,
        item_id: own.itemId ?? null,
        request_id: own.requestId ?? null,
        invocation_index: own.invocationIndex,
      });
    for (const [index, own] of skillItems.entries())
      insertRow(db, measurementSkills, {
        attempt_id: attemptId,
        turn_position: position,
        position: index,
        item_id: own.itemId,
        skill: own.skill,
        status: own.status ?? null,
        started_at_ms: own.startedAtMs ?? null,
        invocation_index: own.invocationIndex ?? null,
      });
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

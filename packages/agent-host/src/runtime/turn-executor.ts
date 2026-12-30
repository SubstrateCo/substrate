import type { NativeSessionRow, NewTurnEvent } from "@substrate/client-storage/agent-work";
import {
  agentApps,
  managedPrefix,
  POLICY_ROTATE_BELOW,
  POLICY_VERSION,
  policyChangesSince,
  type TurnContext,
} from "@substrate/contracts/agent-tools";
import {
  agentActivityMaxLength,
  memorySpace,
  memoryLimits,
  type EnvelopeResumeNote,
  type MemoryEntry,
  type TurnAttentionReason,
  type TurnEventData,
  type TurnInterruption,
} from "@substrate/contracts/agent-work";
import { interruptionNote, type HostTurn } from "@substrate/contracts/agent-work/control";
import type { HarnessEvent, TurnResult } from "@substrate/contracts/harness-runtime";

import type { CatalogAgent, HostFinish, HostProgress } from "../ports.ts";
import { availableLocalTools } from "../tools/available-local-tools.ts";
import { ownerInputSources } from "../tools/memory-sources.ts";
import {
  envelopeItem,
  handoffChange,
  localTime,
  renderEnvelope,
  sortItems,
  threadContextItem,
  unsentAnswerNudge,
} from "../turns/envelope.ts";
import { turnOutcome } from "../turns/outcome.ts";
import { automationMetrics } from "./automation-metrics.ts";
import type { LiveTurn, RuntimeContext } from "./context.ts";
import {
  classifyFailure,
  type FailureClassification,
  nativeStorageFailure,
  retryDelayMs,
  startupFailureMessage,
} from "./failures.ts";
import { harnessSession } from "./harness.ts";
import { MemoryBudget, MemoryBudgetError } from "./memory/budget.ts";
import { excludePrivateMemory, prepareMemoryChanges, scopedSnapshot } from "./memory/memory.ts";
import { commitEmptyReview, prepareReflection } from "./memory/reflection.ts";
import { memoryQuery } from "./memory/relevance.ts";
import { recordMetric } from "./metrics.ts";
import { createRequestBridge } from "./requests.ts";
import { inaccessibleItems, sourceRequest } from "./source-check.ts";
import { threadHistory } from "./thread-history.ts";
import { runtimeCall, type RuntimeTask, type RuntimeWork, RuntimeWorkError } from "./work.ts";
import { Deferred, Effect, Result } from "effect";
import { createHash } from "node:crypto";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

const unknownFailureRetries = 6;
const unknownFailureWindowMs = 30 * 60_000;
const reportDelayMs = 2_000;
const stopTimeoutMs = 20_000;
const replyRecoveryMs = 10 * 60_000;

function endedStatus(interruption: TurnInterruption | null) {
  return interruption === "stop" ? "cancelled" : "interrupted";
}

function temporary(failure: FailureClassification) {
  return failure.kind === "outage" || failure.kind === "transient";
}

function retryDelay(attempts: number, failure: FailureClassification) {
  return retryDelayMs(attempts, temporary(failure) ? failure.retryAfterSeconds : 0);
}

type InterruptResult = "pending" | "gone";
type TurnRef = Pick<LiveTurn, "turnId" | "attempt" | "sessionId" | "userAgentId" | "handoff">;

const refOf = (turn: HostTurn["turn"]): TurnRef => ({
  turnId: turn.id,
  attempt: turn.attempt,
  sessionId: turn.sessionId,
  userAgentId: turn.userAgentId,
  handoff: turn.handoff,
});

interface StartingTurn {
  ref: TurnRef;
  keeper: boolean;
  phase?: "recorded" | "live" | "submitted";
  stop?: TurnInterruption;
  released?: boolean;
}

export function createTurnExecutor(
  context: RuntimeContext,
  deps: {
    /** How many host cycles have read the live turns so far. */
    cycles: () => number;
    work: RuntimeWork;
    schedule: (task: Effect.Effect<void>) => () => void;
  },
) {
  const live = new Map<string, LiveTurn>();
  // Best effort within this process: old IDs are evicted, and a restart forgets them.
  const automationRecorded = new Set<string>();
  const automationRecordedLimit = 1024;
  const starting = new Map<string, StartingTurn>();
  const ending = new Set<string>();
  const heldSessions = new Set<string>();
  const compacting = new Map<string, { userAgentId?: string; ids: Set<string> }>();
  const backoff = new Map<string, { attempts: number; since: number }>();
  const waitUntil = new Map<string, number>();
  const recoveries = new Map<
    string,
    { attempt: number; failures: number; due: number; cancel: () => void }
  >();
  const unreported = new Map<string, HostFinish>();
  let synchronized = false;
  const org = context.organizationId;
  const { nativeSessions, turnRuns } = context.store;

  const isLive = (state: LiveTurn) => live.get(state.turnId) === state;

  function recordTurn(state: LiveTurn, failed: boolean, usage: LiveTurn["usage"]) {
    if (state.kind !== "unattended" || !state.metricStarted) return;
    state.metricStarted = false;
    let workload: "memory" | "handoff" | "routine" | "subscription" | "other" = "other";
    if (state.session.kind === "memory") workload = "memory";
    else if (state.handoff) workload = "handoff";
    else if (
      state.session.kind === "routine" ||
      state.items.some((item) => item.source === "routine")
    )
      workload = "routine";
    else if (
      state.session.kind === "subscription" ||
      state.items.some(
        (item) => item.source === "subscription_event" || item.source === "subscription_review",
      )
    )
      workload = "subscription";
    recordMetric(context, {
      kind: "turn",
      workload,
      failed,
      applied: state.reflection?.applied ?? null,
      totalTokens: usage?.totalTokens ?? state.usage?.totalTokens ?? null,
      inputTokens: usage?.inputTokens ?? state.usage?.inputTokens ?? null,
      cachedInputTokens: usage?.cachedInputTokens ?? state.usage?.cachedInputTokens ?? null,
      outputTokens: usage?.outputTokens ?? state.usage?.outputTokens ?? null,
      reasoningTokens: usage?.reasoningTokens ?? state.usage?.reasoningTokens ?? null,
    });
  }

  function liveAttempt(turn: TurnContext) {
    const state = live.get(turn.turnId);
    return state?.attempt === turn.attempt ? state : undefined;
  }

  function runningAttempt(turn: TurnContext) {
    const state = liveAttempt(turn);
    return state && !state.stopping && !state.released ? state : undefined;
  }

  const rotate = (sessionId: string) =>
    runtimeCall(() => nativeSessions.rotate(org, sessionId, context.now()));

  function whileEnding<A>(turnId: string, task: RuntimeTask<A>) {
    ending.add(turnId);
    return task.pipe(Effect.ensuring(Effect.sync(() => ending.delete(turnId))));
  }

  const append = (turn: TurnContext, events: NewTurnEvent[]) =>
    runtimeCall(() => context.store.events.append(org, turn, events, context.now()));

  const closeNative = (sessionId: string) =>
    harnessSession(context, sessionId)
      .close()
      .pipe(
        Effect.catch(() =>
          Effect.sync(() => context.log(`Could not close native session ${sessionId}.`)),
        ),
      );

  const appendTerminal = (turn: TurnContext, events: NewTurnEvent[]) =>
    append(turn, events).pipe(
      Effect.catch(() =>
        Effect.sync(() =>
          context.log(`Could not record the end of turn ${turn.turnId}, attempt ${turn.attempt}.`),
        ),
      ),
    );

  const progress = Effect.fnUntraced(function* (
    state: TurnContext,
    input: Omit<HostProgress, "attempt">,
  ) {
    const status = yield* Effect.result(
      runtimeCall(() =>
        context.host.progress(org, state.turnId, { attempt: state.attempt, ...input }),
      ),
    );
    if (Result.isSuccess(status)) {
      if (status.success === "stopping") context.changed({});
    } else if (!temporary(classifyFailure(status.failure))) context.changed({});
  });

  const requests = createRequestBridge(context, {
    append,
    isLive,
    report: (turn, state) =>
      deps.work.fork(progress(turn, { state }), "Could not report agent request state."),
  });

  function takeReport(state: LiveTurn) {
    if (!state.pendingReport) return;
    const { cancel, ...pending } = state.pendingReport;
    delete state.pendingReport;
    cancel();
    return pending;
  }

  const flush = Effect.fnUntraced(function* (state: LiveTurn) {
    const pending = takeReport(state);
    if (!pending) return;
    const { consumed, ...fields } = pending;
    yield* progress(state, { consumedItemIds: [...consumed], ...fields });
  });

  function report(state: LiveTurn) {
    if (state.pendingReport) return state.pendingReport;
    const pending: NonNullable<LiveTurn["pendingReport"]> = {
      consumed: new Set(),
      cancel: context.later(() => {
        if (state.pendingReport === pending && isLive(state)) return flush(state);
      }, reportDelayMs),
    };
    state.pendingReport = pending;
    return pending;
  }

  const reportEnd = Effect.fn("agentHost.reportEnd")(function* (turnId: string, input: HostFinish) {
    const result = yield* Effect.result(runtimeCall(() => context.host.finish(org, turnId, input)));
    if (Result.isSuccess(result)) {
      unreported.delete(turnId);
      return result.success;
    }
    if (temporary(classifyFailure(result.failure))) unreported.set(turnId, input);
    else unreported.delete(turnId);
    context.log("Could not report the end of an agent turn.");
    return null;
  });

  function beginAttempt(
    { turnId, attempt, userAgentId, sessionId }: TurnRef,
    epoch: number,
    envelope: string,
    prefix = "",
    memoryCursor: number | null = null,
  ) {
    const run = { turnId, attempt, sessionId, userAgentId, epoch, envelope, memoryCursor };
    return runtimeCall(() =>
      turnRuns.begin(org, { ...run, prefixHash: sha256(prefix) }, context.now()),
    );
  }

  const recordUnstartedEnd = Effect.fnUntraced(function* (
    turn: TurnRef,
    status: TurnEventData["turn_finished"]["status"],
  ) {
    const pending = starting.get(turn.turnId);
    const events: NewTurnEvent[] = [{ kind: "turn_finished", data: { status, outcome: null } }];
    if (pending?.phase === "recorded") return yield* appendTerminal(turn, events);
    if (!pending?.keeper) return;
    const runs = yield* runtimeCall(() => turnRuns.forTurn(org, turn.turnId));
    if (!runs.some((run) => run.attempt === turn.attempt)) {
      const native = yield* runtimeCall(() => nativeSessions.get(org, turn.sessionId));
      const envelope = renderEnvelope({
        time: new Date(context.now()).toISOString(),
        session: "memory",
        kind: "unattended",
        attempt: turn.attempt,
        changes: [],
        items: [],
        resume: null,
      });
      yield* beginAttempt(turn, native?.epoch ?? 0, envelope);
    }
    yield* appendTerminal(turn, events);
  });

  function releaseLive(state: LiveTurn) {
    if (!isLive(state)) return false;
    live.delete(state.turnId);
    Deferred.doneUnsafe(state.ended, Effect.void);
    return true;
  }

  const needsAttention = Effect.fn("agentHost.needsAttention")(function* (
    turn: TurnRef,
    reason: TurnAttentionReason,
    error: string,
  ) {
    const pending = starting.get(turn.turnId);
    if (pending?.phase === "live" || pending?.phase === "submitted") {
      const state = liveAttempt(turn);
      // Native completion may have won the race with the cursor write.
      if (!state) return;
      return yield* finish(state, { status: "failed", error }, { close: true });
    }
    yield* requests.closeTurn(turn.turnId);
    const discard = turn.handoff || pending?.keeper;
    if (discard) yield* closeNative(turn.sessionId);
    const finished = yield* reportEnd(turn.turnId, {
      attempt: turn.attempt,
      status: discard ? "failed" : "needs_attention",
      ...(!discard && { attentionReason: reason }),
      error,
    });
    yield* recordUnstartedEnd(turn, discard ? "failed" : (finished?.status ?? "needs_attention"));
    if (discard) yield* rotate(turn.sessionId);
    context.changed({ userAgentId: turn.userAgentId, turnId: turn.turnId });
  });

  const endUnstarted = Effect.fnUntraced(function* (turn: TurnRef, interruption: TurnInterruption) {
    const status = endedStatus(interruption);
    yield* reportEnd(turn.turnId, { attempt: turn.attempt, status, interruption });
    yield* recordUnstartedEnd(turn, status);
    context.changed({ userAgentId: turn.userAgentId, turnId: turn.turnId });
  });

  const startupFailure = Effect.fn("agentHost.startupFailure")(function* (
    turn: TurnRef,
    cause: unknown,
    stage: "prepare" | "sync" | "admit" | "open" = "prepare",
  ) {
    const failure = classifyFailure(cause);
    if (stage === "open") {
      if (failure.code === "resume-failed")
        return yield* needsAttention(turn, "resume_failed", startupFailureMessage(failure.code));
      if (failure.code !== "native-database-locked" && !temporary(failure))
        return yield* needsAttention(turn, "failed", startupFailureMessage(failure.code));
    } else if (stage === "sync" || stage === "admit") {
      if (failure.kind === "released") return context.changed({});
      if (stage === "sync" && failure.kind === "definitive")
        return yield* needsAttention(turn, "failed", startupFailureMessage(failure.code));
    }

    const state = live.get(turn.turnId);
    if (state) return yield* lostNative(state, { close: true });
    synchronized = false;
    const now = context.now();
    const previous = backoff.get(turn.sessionId);
    const failures = { attempts: (previous?.attempts ?? 0) + 1, since: previous?.since ?? now };
    backoff.set(turn.sessionId, failures);
    if (
      failure.kind !== "outage" &&
      (failures.attempts > unknownFailureRetries || now - failures.since >= unknownFailureWindowMs)
    ) {
      backoff.delete(turn.sessionId);
      return yield* needsAttention(turn, "failed", startupFailureMessage(failure.code));
    }
    const delay = retryDelay(failures.attempts, failure);
    const result = yield* runtimeCall(() =>
      context.host.retryLater(org, turn.turnId, { attempt: turn.attempt, delayMs: delay }),
    ).pipe(Effect.catch(() => Effect.succeed("kept" as const)));
    if (result === "kept") waitUntil.set(turn.turnId, now + delay);
    context.log("Agent work waits for Substrate or the harness to be reachable.");
    context.later(() => context.changed({}), delay);
    context.changed({ userAgentId: turn.userAgentId });
  });

  const resumeNote = Effect.fnUntraced(function* (turnId: string, previousAttempt: number) {
    const events = yield* runtimeCall(() =>
      context.store.events.ofKinds(org, turnId, ["tool_started", "tool_completed", "output"]),
    );
    const titles = new Map<string, string>();
    const open = new Set<string>();
    const completed: string[] = [];
    const outputs: string[] = [];
    for (const event of events) {
      if (event.kind === "tool_started" && event.itemId) {
        titles.set(event.itemId, event.data.title);
        open.add(event.itemId);
      }
      if (event.kind === "tool_completed" && event.itemId) {
        completed.push(titles.get(event.itemId) ?? event.itemId);
        open.delete(event.itemId);
      }
      if (event.kind === "output") outputs.push(`${event.data.kind} ${event.data.id}`);
    }
    return {
      turnId,
      previousAttempt,
      completedTools: completed,
      unfinishedTools: [...open].map((itemId) => titles.get(itemId) ?? itemId),
      outputs,
    };
  });

  const prefix = Effect.fnUntraced(function* (
    native: NativeSessionRow,
    agent: CatalogAgent,
    handoff: boolean,
    isolated: boolean,
    profileAndNotes: RuntimeTask<MemoryEntry[]>,
  ) {
    // A session keeps its prefix bytes across policy versions that do not rotate it.
    if (
      !isolated &&
      native.prefix &&
      (handoff || (native.policyVersion ?? 0) >= POLICY_ROTATE_BELOW)
    )
      return { value: native.prefix, workspace: native.workspace };
    const enabledApps = yield* runtimeCall(() => context.enabledApps());
    const value = managedPrefix({
      agentName: agent.name,
      agentId: native.userAgentId,
      organizationId: org,
      enabledApps: agentApps(enabledApps, agent),
      profileEntries: (yield* profileAndNotes).filter((entry) => entry.scope.kind === "profile"),
    });
    const workspace = native.prefix
      ? native.workspace
      : yield* runtimeCall(() => context.store.workspaces.get(org, native.userAgentId));
    if (!isolated)
      yield* runtimeCall(() =>
        context.store.nativeSessions.setPrefix(
          org,
          native.sessionId,
          { prefix: value, policyVersion: POLICY_VERSION, workspace },
          context.now(),
        ),
      );
    return { value, workspace };
  });

  /** The policy version whose updates an open session reads in this turn, or null for none. */
  function unreadPolicy(native: NativeSessionRow, handoff: boolean) {
    const version = native.policyVersion;
    const reads =
      !handoff &&
      native.prefix !== null &&
      version !== null &&
      version >= POLICY_ROTATE_BELOW &&
      version < POLICY_VERSION;
    return reads ? version : null;
  }

  const changes = Effect.fnUntraced(function* (native: NativeSessionRow, handoffTurn: boolean) {
    const unread = unreadPolicy(native, handoffTurn);
    const policy = unread === null ? [] : policyChangesSince(unread);
    if (native.epoch === 0 || native.epochTurns > 0) return policy;
    const handoff = yield* runtimeCall(() =>
      context.store.handoffs.get(org, native.sessionId, native.epoch - 1),
    );
    if (!handoff) return policy;
    return [handoffChange(handoff), ...policy];
  });

  const nativeSession = Effect.fn("agentHost.nativeSession")(function* (
    hostTurn: HostTurn,
    harness: NativeSessionRow["harness"],
  ) {
    const { turn, session } = hostTurn;
    const now = context.now();
    const native = yield* runtimeCall(() =>
      context.store.nativeSessions.ensure(
        org,
        { sessionId: session.id, userAgentId: session.userAgentId, harness },
        now,
      ),
    );
    const reset = session.resetGeneration > native.resetGeneration;
    // Shared sessions opened before audience filtering may already contain private memory.
    // Do not resume or hand off that native context into a new shared turn.
    const unsafeSharedContext =
      excludePrivateMemory(session) && !!native.prefix && (native.policyVersion ?? 0) < 53;
    if (!reset && !unsafeSharedContext && (!native.rotation || turn.handoff)) return native;
    yield* closeNative(session.id);
    if (reset)
      yield* runtimeCall(() =>
        context.store.nativeSessions.applyReset(org, session.id, session.resetGeneration, now),
      );
    else yield* runtimeCall(() => context.store.nativeSessions.rotate(org, session.id, now));
    return (yield* runtimeCall(() => context.store.nativeSessions.get(org, session.id)))!;
  });

  const input = Effect.fn("agentHost.input")(function* (
    hostTurn: HostTurn,
    threadCursor: NativeSessionRow["threadCursor"],
    instructions: string,
  ) {
    const { turn, session } = hostTurn;
    const batch = hostTurn.items.filter((item) => !item.steered && item.status === "submitted");
    const sources = yield* runtimeCall(() => context.server.sources(org, sourceRequest(batch)));
    const messages = new Map(sources.messages.map((message) => [message.id, message]));
    const inaccessible = inaccessibleItems(batch, messages);
    const remaining = sortItems(batch.filter((item) => !inaccessible.includes(item)));
    const items = remaining.flatMap((item) => {
      const rendered = envelopeItem(item, { sessionKind: session.kind, messages });
      return rendered ? [rendered] : [];
    });
    const reviewMessages = new Set(
      remaining.flatMap(({ sourceRef }) =>
        sourceRef.source === "subscription_review" ? (sourceRef.review?.messageIds ?? []) : [],
      ),
    );
    for (const id of reviewMessages) {
      const message = messages.get(id);
      if (message) items.unshift(threadContextItem(message));
    }
    let reflection: LiveTurn["reflection"] = null;
    if (session.kind === "memory") {
      const { text, ...review } = yield* prepareReflection(context, hostTurn, instructions);
      for (const item of items) item.body = text;
      reflection = review;
    }
    let threadMessageIds: string[] = [];
    const thread = session.kind === "thread" || session.kind === "dm" ? session.origin : null;
    if (thread?.threadId && !turn.handoff) {
      const { conversationId, threadId } = thread;
      const claimed = sources.messages.filter(
        (message) => message.threadId === threadId || message.id === threadId,
      );
      const fresh = yield* runtimeCall(() =>
        threadHistory(context, conversationId, threadId, claimed, turn.createdAt, threadCursor),
      );
      const ids = [...new Set(fresh)].filter((id) => !messages.has(id));
      const snapshot = yield* runtimeCall(() => context.server.sources(org, ids));
      for (const message of snapshot.messages) messages.set(message.id, message);
      items.unshift(...snapshot.messages.map(threadContextItem));
      // Thread messages are context, not sources: the turn is placed under its own inputs.
      threadMessageIds = [...snapshot.messages, ...claimed].map((message) => message.id);
    }
    return {
      sources,
      messages,
      inaccessible,
      remaining,
      items,
      thread,
      threadMessageIds,
      reflection,
    };
  });

  function submitTurn(state: LiveTurn, input: { text: string; submissionId?: string }) {
    return state.native.submit({
      mode: state.kind,
      input: {
        inputIds: state.items.map((item) => item.id),
        ...input,
        awaitFollowUp: needsReply(state),
      },
      context: {
        turnId: state.turnId,
        attempt: state.attempt,
        localTools: availableLocalTools(state),
        managedTools: state.session.kind !== "memory" && !state.handoff,
      },
    });
  }

  const prepare = Effect.fn("agentHost.prepare")(function* (hostTurn: HostTurn, ref: TurnRef) {
    const { turn, session } = hostTurn;
    const lookup = runtimeCall(() => context.agents.get(turn.userAgentId));
    let found = yield* Effect.result(lookup);
    if (Result.isSuccess(found) && !found.success?.enabled) {
      context.agents.invalidate();
      found = yield* Effect.result(lookup);
    }
    if (Result.isFailure(found)) return yield* startupFailure(ref, found.failure);
    const agent = found.success;
    if (!agent?.enabled)
      return yield* needsAttention(ref, "failed", "The agent is not set up on this desktop.");
    const recovery = turn.attempt > 1 || turn.resumesTurnId !== null || turn.recoveries > 0;
    const direct = turn.kind === "interactive" && !recovery && !turn.handoff;
    // Limit the context the host supplies. Native permissions belong to the harness.
    const isolated =
      !direct ||
      (session.kind === "dm" && !!session.destination) ||
      hostTurn.items.some((item) => item.source === "record_event");
    const native = yield* nativeSession(hostTurn, agent.harness);
    if (session.kind === "memory") {
      yield* closeNative(session.id);
      yield* rotate(session.id);
      Object.assign(native, yield* runtimeCall(() => nativeSessions.get(org, session.id)));
    }
    const load = (cursor: NativeSessionRow["threadCursor"]) =>
      Effect.result(input(hostTurn, cursor, agent.instructions));
    const batch = yield* load(isolated ? null : native.threadCursor);
    if (Result.isFailure(batch)) return yield* startupFailure(ref, batch.failure);
    const loaded = batch.success;
    const ownerRecovery =
      recovery &&
      turn.kind === "interactive" &&
      !turn.handoff &&
      hostTurn.items.length > 0 &&
      hostTurn.items.every((item) => {
        if (item.source !== "owner_message" || item.sourceRef.source !== "owner_message")
          return false;
        const source = loaded.messages.get(item.sourceRef.messageId);
        return (
          source?.author.kind === "owner" &&
          source.conversationId === session.origin?.conversationId
        );
      });
    let resume: EnvelopeResumeNote | null = null;
    if (turn.attempt > 1) resume = yield* resumeNote(turn.id, turn.attempt - 1);
    else if (turn.resumesTurnId) {
      const id = turn.resumesTurnId;
      const previous = (yield* runtimeCall(() => turnRuns.forTurn(org, id))).at(-1);
      if (previous) resume = yield* resumeNote(previous.turnId, previous.attempt);
    }
    const memoryAt = context.now();
    const excludePrivate = excludePrivateMemory(session);
    // A new epoch reads profile and notes for both its prefix and its memory block: read once.
    const profileAndNotes = yield* Effect.cached(
      runtimeCall(() =>
        context.store.memories.list(
          org,
          agent.id,
          isolated ? [{ kind: "profile" }] : [{ kind: "profile" }, { kind: "notes" }],
          memoryAt,
        ),
      ).pipe(
        Effect.map((rows) =>
          isolated || excludePrivate ? rows.filter((entry) => !entry.originPrivate) : rows,
        ),
      ),
    );
    const managed =
      session.kind === "memory"
        ? { value: "", workspace: null }
        : yield* prefix(native, agent, turn.handoff, isolated, profileAndNotes);
    let memoryCursor: number | null = null;
    if (!isolated) {
      const previous = yield* runtimeCall(() => turnRuns.firstMemoryCursor(org, turn.id));
      memoryCursor = previous ? previous.memoryCursor : native.memoryCursor;
    }
    const prepared = yield* Effect.result(
      Effect.gen(function* () {
        if (session.kind === "memory") return [];
        const budget = yield* Effect.try({
          try: () => new MemoryBudget(managed.value),
          catch: (cause) => new RuntimeWorkError({ cause }),
        });
        const memory = yield* prepareMemoryChanges(
          context,
          { ...native, prefix: managed.value, memoryCursor },
          profileAndNotes,
          budget,
          memoryQuery(loaded.items),
          excludePrivate,
        );
        const scopedMemory = yield* scopedSnapshot(
          context,
          turn.userAgentId,
          budget,
          excludePrivate,
        );
        const sources = new Map(loaded.remaining.map((item) => [item.id, item]));
        for (let index = 0; index < loaded.items.length; index++) {
          const item = loaded.items[index]!;
          const source = sources.get(item.id);
          if (source) loaded.items[index] = yield* scopedMemory(source, item);
        }
        return [memory, budget.notice()].filter((value): value is string => !!value);
      }),
    );
    if (Result.isFailure(prepared)) {
      const error =
        prepared.failure instanceof RuntimeWorkError ? prepared.failure.cause : prepared.failure;
      if (error instanceof MemoryBudgetError)
        return yield* needsAttention(ref, "failed", error.message);
      return yield* startupFailure(ref, error);
    }
    const envelopeInput = {
      time: new Date(context.now()).toISOString(),
      local: localTime(context.now()),
      session: session.kind,
      kind: turn.kind,
      attempt: turn.attempt,
      ...(turn.handoff && { handoff: true }),
      changes: [...(isolated ? [] : yield* changes(native, turn.handoff)), ...prepared.success],
      items: loaded.items,
      resume,
    };
    const recordAttempt = (text: string) =>
      beginAttempt(
        { ...ref, sessionId: session.id },
        native.epoch,
        text,
        managed.value,
        memoryCursor,
      ).pipe(Effect.as(text));
    const record = recordAttempt(renderEnvelope(envelopeInput));
    const restoreThread = Effect.gen(function* () {
      const restored = yield* load(null);
      if (Result.isFailure(restored)) {
        yield* closeNative(session.id);
        return yield* startupFailure(ref, restored.failure);
      }
      // Keep the admitted inputs and their scoped memory. Only rebuild the missing context.
      loaded.threadMessageIds = restored.success.threadMessageIds;
      const items = [
        ...restored.success.items.filter((item) => item.source === "thread_context"),
        ...loaded.items.filter((item) => item.source !== "thread_context"),
      ];
      return yield* recordAttempt(renderEnvelope({ ...envelopeInput, items }));
    });
    return { native, isolated, ownerRecovery, loaded, managed, memoryAt, record, restoreThread };
  });

  const start = Effect.fn("agentHost.start")(function* (hostTurn: HostTurn, pending: StartingTurn) {
    const { turn, session } = hostTurn;
    const { ref } = pending;
    const cyclesAtLaunch = deps.cycles();
    const prepared = yield* prepare(hostTurn, ref);
    if (!prepared) return;
    const { native, isolated, loaded, managed } = prepared;
    const main = !pending.keeper;
    const sync = synchronized
      ? undefined
      : yield* Effect.result(runtimeCall(() => context.harness.synchronize()));
    // Reconciliation can request a stop at each asynchronous boundary.
    const stop = pending.stop;
    if (stop) return yield* endUnstarted(ref, stop);
    if (!context.transportAvailable()) return;
    if (sync && Result.isFailure(sync)) return yield* startupFailure(ref, sync.failure, "sync");
    synchronized = true;
    // The start records the sources of a turn that runs, so no progress post follows it.
    const sourceMessages = loaded.sources.messages.map((message) => ({
      messageId: message.id,
      conversationId: message.conversationId,
      threadId: message.threadId,
      createdAt: message.createdAt,
    }));
    const admission = yield* Effect.result(
      runtimeCall(() =>
        context.host.start(org, turn.id, {
          attempt: turn.attempt,
          droppedItemIds: loaded.inaccessible.map((item) => item.id),
          ...(sourceMessages.length && { sourceMessages }),
        }),
      ),
    );
    if (Result.isFailure(admission)) return yield* startupFailure(ref, admission.failure, "admit");
    const status = admission.success;
    if (status === "stopping") return yield* endUnstarted(ref, turn.interruption ?? "stop");
    if (status !== "running" && status !== "waiting") {
      context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
      return;
    }
    if (turn.attempt === 1 && context.recordAgentMetric && !automationRecorded.has(turn.id)) {
      const counts = automationMetrics({ ...hostTurn, items: loaded.remaining }, context.now());
      if (counts.routineInputs || counts.subscriptionInputs) {
        automationRecorded.add(turn.id);
        if (automationRecorded.size > automationRecordedLimit)
          automationRecorded.delete(automationRecorded.values().next().value!);
        recordMetric(context, { kind: "automation", ...counts });
      }
    }
    const original = yield* prepared.record;
    pending.phase = "recorded";
    const handle = harnessSession(context, session.id);
    const open: Parameters<typeof handle.open>[0] = {
      agentId: session.userAgentId,
      folder: main ? "main" : { keeper: true },
      epoch: native.epoch,
      requireResume: !isolated && !!native.nativeSessionId && native.epoch > 0,
      prefix: managed.value,
      mcpServers:
        !main || turn.handoff
          ? []
          : yield* runtimeCall(() =>
              context.store.mcpConnections.forAgent(org, session.userAgentId),
            ),
    };
    if (main && !turn.handoff && managed.workspace) open.workspace = managed.workspace;
    if (isolated && main) open.fresh = true;
    else if (!isolated && native.nativeSessionId) open.nativeSessionId = native.nativeSessionId;
    if (!context.transportAvailable()) return;
    // Reconciliation can release the attempt during open or while restoring the session.
    const released = () => pending.released;
    const abandon = Effect.gen(function* () {
      yield* closeNative(session.id);
      yield* recordUnstartedEnd(ref, "interrupted");
    });
    const connection = yield* Effect.result(handle.open(open));
    if (Result.isFailure(connection)) {
      if (released()) return yield* recordUnstartedEnd(ref, "interrupted");
      return yield* startupFailure(ref, connection.failure, "open");
    }
    if (released()) return yield* abandon;
    const opened = connection.success;
    const restoreThread =
      opened.disposition === "fallback" &&
      native.threadCursor !== null &&
      !!loaded.thread?.threadId;
    const envelope = restoreThread ? yield* prepared.restoreThread : original;
    if (envelope === undefined) return;
    const recordSession = runtimeCall(() =>
      nativeSessions.opened(
        org,
        session.id,
        // prefix() already stored managed.value and its policy version for this epoch.
        { nativeSessionId: opened.nativeSessionId },
        context.now(),
      ),
    );
    // A replacement cannot inherit the old cursor until it receives the restored history.
    const persistSession = !isolated && main && opened.nativeSessionId !== native.nativeSessionId;
    if (!restoreThread && persistSession) yield* recordSession;
    if (released()) return yield* abandon;
    const stopped = pending.stop;
    if (stopped) return yield* endUnstarted(ref, stopped);
    const place = session.destination ?? session.origin;
    const state: LiveTurn = {
      ...ref,
      native: handle.turn(turn.id, turn.generation),
      session,
      kind: turn.kind,
      isolated,
      ownerRecovery: prepared.ownerRecovery,
      generation: turn.generation,
      epoch: native.epoch,
      harness: opened.harness,
      capabilities: opened.capabilities,
      mcpRevisions: new Map(open.mcpServers.map(({ id, revision }) => [id, revision])),
      items: loaded.remaining,
      steered: new Set(),
      consumed: new Set(),
      stillQueued: [],
      approvals: new Map<string, Parameters<LiveTurn["approvals"]["set"]>[1]>(),
      stopping: null,
      released: false,
      wrappedUp: !turn.autoContinue,
      usage: null,
      activity: null,
      conversationId: place?.conversationId ?? null,
      threadId: place?.threadId ?? null,
      sourceMessages,
      ownerInputSources: ownerInputSources(envelope, turn.id, session.kind === "dm"),
      outputs: [],
      answeredInPlace: false,
      nudged: false,
      reflection: loaded.reflection,
      events: deps.work.serial(),
      ended: Deferred.makeUnsafe<void>(),
    };
    if (!state.reflection?.committed && !context.transportAvailable()) return;
    live.set(turn.id, state);
    pending.phase = "live";
    if (state.reflection?.committed) return yield* finish(state, { status: "completed" });
    const submitted = yield* Effect.result(
      submitTurn(state, { text: envelope, submissionId: `${turn.id}:${turn.attempt}` }),
    );
    if (Result.isFailure(submitted)) {
      if (!isLive(state)) return;
      yield* state.events.drain;
      if (!isLive(state)) return;
      if (temporary(classifyFailure(submitted.failure)))
        return yield* lostNative(state, { close: true });
      return yield* needsAttention(ref, "failed", "The agent's turn could not start.");
    }
    pending.phase = "submitted";
    if (restoreThread) yield* recordSession;
    if (!isLive(state)) return;
    backoff.delete(session.id);
    if (!isolated) {
      if (main)
        yield* runtimeCall(() =>
          nativeSessions.advanceMemoryCursor(org, session.id, prepared.memoryAt, context.now()),
        );
      if (unreadPolicy(native, turn.handoff) !== null)
        yield* runtimeCall(() =>
          nativeSessions.readPolicyChanges(org, session.id, POLICY_VERSION, context.now()),
        );
      if (loaded.threadMessageIds.length)
        yield* runtimeCall(() =>
          nativeSessions.advanceThreadCursor(
            org,
            session.id,
            loaded.threadMessageIds,
            context.now(),
            state.epoch,
          ),
        );
    }
    const late = pending.stop;
    if (late) yield* requestStop(state, late);
    // A cycle that read the live turns while this one started could not steer into it: run
    // another. Without one, nothing for this turn waits, and hints bring what comes later.
    if (deps.cycles() !== cyclesAtLaunch)
      context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
    else context.progressed({ userAgentId: turn.userAgentId, turnId: turn.id });
  });

  function finishedStatus(state: LiveTurn, result: TurnResult): HostFinish["status"] {
    if (state.stopping) return endedStatus(state.stopping);
    if (result.status === "completed")
      return state.reflection && !state.reflection.committed ? "failed" : "completed";
    if (result.status === "failed")
      return state.handoff || state.session.kind === "memory" ? "failed" : "needs_attention";
    return endedStatus(state.stopping);
  }

  const finish = Effect.fn("agentHost.finish")(function* (
    state: LiveTurn,
    result: TurnResult,
    options: { close?: boolean } = {},
  ) {
    if (!releaseLive(state)) return;
    yield* whileEnding(state.turnId, finishLive(state, result, options.close));
  });

  const finishLive = Effect.fnUntraced(function* (
    state: LiveTurn,
    result: TurnResult,
    close = false,
  ) {
    if (state.reflection && !state.stopping && result.status === "completed") {
      // finishedStatus fails the review if the receipt could not be saved.
      const wasCommitted = state.reflection.committed;
      yield* Effect.result(runtimeCall(() => commitEmptyReview(context, state)));
      if (!wasCommitted && state.reflection.committed && state.reflection.applied === undefined)
        state.reflection.applied = 0;
    }
    const status = finishedStatus(state, result);
    const storageFailure =
      status === "needs_attention" && result.status === "failed" && result.error
        ? nativeStorageFailure(result.error)
        : undefined;
    const capacity =
      status === "failed" && !state.reflection?.committed ? state.reflection?.capacity : undefined;
    const usage = result.usage ?? state.usage;
    recordTurn(state, status !== "completed", usage);
    takeReport(state);
    yield* requests.closeTurn(state.turnId);
    const discard = state.handoff || state.session.kind === "memory";
    if (close || state.isolated || discard) yield* closeNative(state.sessionId);
    const resume = state.handoff ? null : interruptionNote(state.stopping);
    const reason = result.stopReason === "refusal" ? "refused" : "failed";
    const input: HostFinish = {
      attempt: state.attempt,
      status,
      outcome: status === "needs_attention" ? null : turnOutcome(state.outputs),
      error:
        capacity?.message.slice(0, 2000) ??
        (result.status === "completed" && state.reflection && !state.reflection.committed
          ? "Memory review ended without a successful update_memory call."
          : (result.error ?? null)),
      quotaFailure:
        status === "needs_attention" || status === "failed" ? result.quotaFailure : null,
      attentionReason: status === "needs_attention" ? reason : null,
      interruption: state.stopping,
      consumedItemIds: [...new Set([...(result.consumedInputIds ?? []), ...state.consumed])],
      stillQueuedItemIds: state.stillQueued,
      usage,
    };
    if (capacity) input.attentionReason = "memory_capacity";
    if (storageFailure) {
      input.error = `${storageFailure} Check saved changes before retrying. Turn ${state.turnId}, attempt ${state.attempt}.`;
    }
    if (resume !== null && status === "interrupted") input.resume = resume;
    const received = [...state.approvals].flatMap(([id, status]) =>
      status === "received" ? [id] : [],
    );
    if (received.length) input.decidedRequestIds = received;
    const completed = status === "completed" && !discard;
    if (completed || state.handoff) heldSessions.add(state.sessionId);
    const recorded = yield* Effect.gen(function* () {
      const finished = state.released ? null : yield* reportEnd(state.turnId, input);
      // Keep the unfinished attempt and its tool evidence for server-authoritative recovery.
      // A rejected finish is not proof that the server ended this attempt.
      if (!finished && !context.transportAvailable()) return;
      const ended: TurnEventData["turn_finished"] = {
        status: finished?.status ?? status,
        outcome: input.outcome ?? null,
        harness: state.harness,
      };
      if (usage) ended.usage = usage;
      if (capacity && state.reflection) {
        const free = memorySpace(state.reflection.entries);
        ended.memoryRequired = capacity.shortages.map(({ key, amount }) => ({
          key,
          free: (free.get(key) ?? memoryLimits.scopedChars) + amount,
        }));
      }
      const events: NewTurnEvent[] = [];
      if (storageFailure && input.error)
        events.push({ kind: "error", data: { code: "native-storage", message: input.error } });
      events.push({ kind: "turn_finished", data: ended });
      yield* appendTerminal(state, events);
      if (discard) yield* rotate(state.sessionId);
      else if (completed && finished?.status !== "needs_attention")
        yield* runtimeCall(() => nativeSessions.countTurn(org, state.sessionId, context.now()));
      return true;
    }).pipe(Effect.ensuring(Effect.sync(() => heldSessions.delete(state.sessionId))));
    if (!recorded) return;
    context.changed({ userAgentId: state.userAgentId, turnId: state.turnId });
  });

  const recover = Effect.fn("agentHost.recover")(function* (
    turn: Pick<TurnRef, "turnId" | "attempt" | "userAgentId">,
  ) {
    yield* requests
      .closeOrphans(turn)
      .pipe(Effect.catch(() => Effect.sync(() => context.log("Could not close agent requests."))));
    const unfinished = yield* runtimeCall(() => context.store.events.unfinishedTools(org, turn));
    const result = yield* Effect.result(
      runtimeCall(() =>
        context.host.recover(org, turn.turnId, {
          attempt: turn.attempt,
          unfinishedTool: unfinished.titles.length > 0,
          unfinishedToolReplayable: unfinished.replayable,
        }),
      ),
    );
    const previous = recoveries.get(turn.turnId);
    previous?.cancel();
    if (Result.isSuccess(result)) {
      recoveries.delete(turn.turnId);
      return true;
    }
    context.log("Could not recover an agent turn.");
    const failures = (previous?.failures ?? 0) + 1;
    const delay = retryDelay(failures, classifyFailure(result.failure));
    recoveries.set(turn.turnId, {
      attempt: turn.attempt,
      failures,
      due: context.now() + delay,
      cancel: context.later(() => context.changed({}), delay),
    });
    return false;
  });

  const lostNative = Effect.fn("agentHost.lostNative")(function* (
    state: LiveTurn,
    options: { close?: boolean } = {},
  ) {
    if (!releaseLive(state)) return;
    synchronized = false;
    yield* whileEnding(
      state.turnId,
      Effect.gen(function* () {
        if (options.close) yield* closeNative(state.sessionId);
        if (state.stopping || state.released) yield* finishLive(state, { status: "interrupted" });
        else {
          recordTurn(state, true, state.usage);
          yield* flush(state);
          yield* requests.closeTurn(state.turnId, "orphaned");
          yield* recover(state);
        }
      }),
    );
    context.changed({ userAgentId: state.userAgentId, turnId: state.turnId });
  });

  function needsReply(state: LiveTurn) {
    return (
      state.kind === "interactive" &&
      !state.handoff &&
      !state.stopping &&
      !state.released &&
      state.items.some((item) => item.source === "owner_message") &&
      !state.answeredInPlace &&
      !state.outputs.some((output) => output.kind === "request")
    );
  }

  const expireReply = Effect.fnUntraced(function* (state: LiveTurn) {
    if (!isLive(state) || !needsReply(state)) return;
    yield* closeNative(state.sessionId);
    yield* finish(state, { status: "failed", error: "Timed out waiting for the agent's reply." });
  });

  const nudgeUnsentAnswer = Effect.fnUntraced(function* (state: LiveTurn) {
    if (state.nudged || !context.transportAvailable()) return false;
    state.nudged = true;
    context.log("Resuming an unanswered owner request.");
    const started = yield* Effect.isSuccess(submitTurn(state, { text: unsentAnswerNudge }));
    if (!started) return false;
    scheduleDeadline(state, replyRecoveryMs, () =>
      state.events.run(expireReply(state), "Could not end an unanswered agent turn."),
    );
    return true;
  });

  const handle = Effect.fnUntraced(function* (
    state: LiveTurn,
    event: Exclude<HarnessEvent, { type: "compaction" }>,
  ) {
    switch (event.type) {
      case "turn.started":
        state.metricStarted = true;
        yield* append(state, [{ kind: "turn_started", data: {} }]);
        return;
      case "text":
        if (event.text) {
          yield* append(state, [{ kind: "text", data: { text: event.text } }]);
        }
        return;
      case "item.started":
        state.activity = event.title;
        yield* append(state, [
          {
            kind: "tool_started",
            itemId: event.itemId,
            data: {
              itemType: event.itemType,
              title: event.title,
              hostTool: event.hostTool === true,
            },
          },
        ]);
        report(state).activity = event.title.slice(0, agentActivityMaxLength);
        break;
      case "item.completed":
        yield* append(state, [
          { kind: "tool_completed", itemId: event.itemId, data: { status: event.status } },
        ]);
        return;
      case "item.updated": {
        const progress: Extract<NewTurnEvent, { kind: "tool_updated" }> = {
          kind: "tool_updated",
          itemId: event.itemId,
          data: { title: event.title, itemType: event.itemType },
        };
        if (event.status) progress.data.status = event.status;
        if (event.summary !== undefined) progress.data.summary = event.summary;
        yield* append(state, [progress]);
        const ongoing =
          event.status !== "completed" && event.status !== "failed" && event.status !== "cancelled";
        if (ongoing && event.title !== state.activity) {
          state.activity = event.title;
          report(state).activity = event.title.slice(0, agentActivityMaxLength);
        }
        break;
      }
      case "plan.updated":
        yield* append(state, [{ kind: "plan", data: { plan: event.plan } }]);
        break;
      case "request.opened":
        yield* requests.opened(state, event);
        return;
      case "request.closed":
        yield* requests.withdrawn(state, event.requestId);
        return;
      case "input.consumed":
        state.consumed.add(event.inputId);
        yield* append(state, [{ kind: "input_consumed", data: { inputId: event.inputId } }]);
        if (state.steered.has(event.inputId)) report(state).consumed.add(event.inputId);
        break;
      case "usage.updated":
        // Owner decision D9: no row per update; turn_finished keeps the attempt's last usage.
        state.usage = event.usage;
        report(state).usage = event.usage;
        return;
      case "quota.updated":
        // Connection-scoped quota is handled before turn event routing.
        return;
      case "error":
        yield* append(state, [
          { kind: "error", data: { code: event.code, message: event.message } },
        ]);
        return;
      case "notice":
        yield* append(state, [
          event.severity === "info"
            ? { kind: "note", data: { text: event.message } }
            : { kind: "error", data: { code: "notice", message: event.message } },
        ]);
        return;
      case "turn.completed":
        if (event.result.status === "completed" && needsReply(state)) {
          if (yield* nudgeUnsentAnswer(state)) return;
          if (needsReply(state)) {
            context.log("Agent ended without answering the owner.");
            yield* finish(state, {
              ...event.result,
              status: "failed",
              error: "The agent finished without sending a reply to your request.",
            });
            return;
          }
        }
        yield* finish(state, event.result);
        return;
      case "session.closed":
        yield* lostNative(state);
        return;
    }
    context.progressed({ turnId: state.turnId });
  });

  function compactionText(event: Extract<HarnessEvent, { type: "compaction" }>) {
    return `Context compaction ${event.compactionId}: ${event.status}${event.error ? ` — ${event.error}` : ""}`;
  }

  function observeCompaction(
    event: Extract<HarnessEvent, { type: "compaction" }>,
    userAgentId?: string,
  ) {
    const previous = compacting.has(event.sessionId);
    const current = compacting.get(event.sessionId) ?? { userAgentId, ids: new Set<string>() };
    if (event.status === "in_progress") current.ids.add(event.compactionId);
    else if (["completed", "failed", "cancelled"].includes(event.status))
      current.ids.delete(event.compactionId);
    if (current.ids.size) compacting.set(event.sessionId, current);
    else compacting.delete(event.sessionId);
    return previous !== compacting.has(event.sessionId);
  }

  const noteOutside = Effect.fnUntraced(function* (
    event: Extract<HarnessEvent, { type: "text" | "compaction" }>,
    state?: LiveTurn,
  ) {
    if (event.type === "text" && !event.text) return;
    const latest =
      state ??
      (yield* runtimeCall(() => context.store.turnRuns.latestInSession(org, event.sessionId)));
    if (latest) {
      yield* append(latest, [
        {
          kind: "note",
          data: { text: event.type === "text" ? event.text : compactionText(event) },
        },
      ]);
      context.progressed({ turnId: latest.turnId });
    }
    if (event.type === "compaction" && observeCompaction(event, latest?.userAgentId) && latest)
      context.changed({ userAgentId: latest.userAgentId });
  });

  const outside = deps.work.serial();
  const quotaRenewIntervalMs = 5 * 60_000;
  const quotas = new Map<
    string,
    { event: Extract<HarnessEvent, { type: "quota.updated" }>; reportedAt: number | null }
  >();
  const reportQuota = Effect.fnUntraced(function* (
    event: Extract<HarnessEvent, { type: "quota.updated" }>,
  ) {
    const entry = quotas.get(event.sessionId);
    if (event.snapshot && entry?.event !== event) return;
    const native = yield* runtimeCall(() => context.store.nativeSessions.get(org, event.sessionId));
    if (!native) return;
    yield* runtimeCall(() =>
      context.host.quota(org, {
        userAgentId: native.userAgentId,
        harness: native.harness,
        connectionId: event.connectionId,
        snapshot: event.snapshot,
        receivedAt: new Date(event.timestamp).toISOString(),
      }),
    );
    if (event.snapshot && quotas.get(event.sessionId)?.event === event)
      quotas.set(event.sessionId, { event, reportedAt: context.now() });
  });

  const interrupt = Effect.fn("agentHost.interrupt")(function* (
    state: LiveTurn,
  ): Effect.fn.Return<InterruptResult> {
    if (!isLive(state)) return "gone";
    return yield* state.native.interrupt().pipe(
      Effect.map((receipt): InterruptResult => {
        state.stillQueued.push(...(receipt.stillQueuedInputIds ?? []));
        return "pending";
      }),
      Effect.catch((error) =>
        Effect.succeed<InterruptResult>(
          classifyFailure(error).code === "no-live-turn" ? "gone" : "pending",
        ),
      ),
      Effect.raceFirst(Deferred.await(state.ended).pipe(Effect.as<InterruptResult>("gone"))),
    );
  });

  const end = Effect.fn("agentHost.end")(function* (
    turns: LiveTurn[],
    interruption: TurnInterruption,
    closeOrganization?: Effect.Effect<void>,
  ) {
    const states = turns.filter(isLive);
    for (const state of states) state.stopping ??= interruption;
    if (closeOrganization) yield* closeOrganization;
    else
      for (const state of states) {
        if (state.released) yield* interrupt(state);
        yield* closeNative(state.sessionId);
      }
    for (const state of states) {
      yield* state.events.drain;
      yield* finish(state, { status: "interrupted" }).pipe(
        Effect.catch(() => Effect.sync(() => context.log("Could not end an agent turn."))),
      );
    }
  });

  function scheduleDeadline(state: LiveTurn, delay: number, expire: () => void) {
    return deps.schedule(
      Deferred.await(state.ended).pipe(
        Effect.timeoutOrElse({
          duration: delay,
          orElse: () =>
            Effect.sync(() => {
              if (isLive(state)) expire();
            }),
        }),
      ),
    );
  }

  const requestStop = Effect.fn("agentHost.requestStop")(function* (
    state: LiveTurn,
    interruption: TurnInterruption,
  ) {
    if (!isLive(state)) return;
    if (state.stopping) {
      if (state.stopping === "owner" && interruption === "stop") state.stopping = interruption;
      return;
    }
    state.stopping = interruption;
    const cancel = scheduleDeadline(state, stopTimeoutMs, () => {
      if (context.transportAvailable())
        deps.work.fork(end([state], interruption), "Could not end a stopped agent turn.");
    });
    if ((yield* interrupt(state)) === "gone") {
      cancel();
      yield* finish(state, { status: "interrupted" });
    }
  });

  function launch(hostTurn: HostTurn) {
    if (!context.transportAvailable()) return;
    const id = hostTurn.turn.id;
    const pending: StartingTurn = {
      ref: refOf(hostTurn.turn),
      keeper: hostTurn.session.kind === "memory",
    };
    starting.set(id, pending);
    deps.work.fork(
      start(hostTurn, pending).pipe(
        Effect.catchCause(() =>
          needsAttention(
            pending.ref,
            "failed",
            pending.phase === "submitted"
              ? "The agent started, but the desktop could not save session progress. Check saved changes before retrying."
              : "The agent could not start.",
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            starting.delete(id);
            if (pending.released) context.changed({});
          }),
        ),
      ),
      "Could not start an agent turn.",
    );
  }

  return {
    markStopping(interruption: TurnInterruption) {
      for (const state of live.values()) state.stopping ??= interruption;
      for (const pending of starting.values()) pending.stop = interruption;
    },
    busy(agentId: string) {
      return (
        [...starting.values()].some(({ ref }) => ref.userAgentId === agentId) ||
        [...live.values()].some((turn) => turn.userAgentId === agentId) ||
        [...compacting.values()].some((session) => session.userAgentId === agentId)
      );
    },
    live,
    liveAttempt,
    runningAttempt,
    requests,
    busySessionIds() {
      return [
        ...new Set([
          ...heldSessions,
          ...compacting.keys(),
          ...[...live.values()].map((turn) => turn.sessionId),
          ...[...starting.values()].map(({ ref }) => ref.sessionId),
        ]),
      ];
    },
    unsynchronize() {
      synchronized = false;
    },
    reconcile: Effect.fn("agentHost.reconcile")(function* (turns: HostTurn[]) {
      const now = context.now();
      const byId = new Map(turns.map((entry) => [entry.turn.id, entry.turn]));
      for (const [id, pending] of starting) {
        if (byId.get(id)?.attempt !== pending.ref.attempt) pending.released = true;
      }
      for (const [id, retry] of recoveries) {
        if (byId.get(id)?.attempt === retry.attempt) continue;
        retry.cancel();
        recoveries.delete(id);
      }
      for (const state of live.values()) {
        const turn = byId.get(state.turnId);
        if (!turn || turn.attempt !== state.attempt) {
          state.released = true;
          yield* end([state], "moved");
        } else if (turn.status === "stopping")
          deps.work.fork(
            requestStop(state, turn.interruption ?? "stop"),
            "Could not end an agent turn.",
          );
      }
      const activeSessions = new Set(turns.map((entry) => entry.session.id));
      for (const turnId of waitUntil.keys()) if (!byId.has(turnId)) waitUntil.delete(turnId);
      for (const [sessionId, entry] of backoff)
        if (!activeSessions.has(sessionId) && now - entry.since >= unknownFailureWindowMs)
          backoff.delete(sessionId);
      for (const hostTurn of turns) {
        const { turn } = hostTurn;
        if (live.has(turn.id) || ending.has(turn.id) || unreported.has(turn.id)) continue;
        const startingTurn = starting.get(turn.id);
        if (startingTurn) {
          if (turn.status === "stopping") startingTurn.stop = turn.interruption ?? "stop";
          continue;
        }
        const kept = waitUntil.get(turn.id);
        if (kept !== undefined && kept > now) continue;
        waitUntil.delete(turn.id);
        if (turn.status === "assigned" || kept !== undefined) launch(hostTurn);
        else {
          if ((recoveries.get(turn.id)?.due ?? 0) > now) continue;
          const recovered = yield* whileEnding(turn.id, recover(refOf(turn)));
          if (recovered) context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
        }
      }
    }),
    reportEnds: Effect.fnUntraced(function* () {
      for (const [turnId, input] of unreported) yield* reportEnd(turnId, input);
      const now = context.now();
      for (const { event, reportedAt } of quotas.values())
        if (reportedAt === null || now - reportedAt >= quotaRenewIntervalMs)
          outside.run(reportQuota(event), "Could not renew account usage.");
    }),
    onEvent(event: HarnessEvent) {
      if (event.type === "quota.updated") {
        if (event.snapshot) quotas.set(event.sessionId, { event, reportedAt: null });
        else if (quotas.get(event.sessionId)?.event.connectionId === event.connectionId)
          quotas.delete(event.sessionId);
        outside.run(reportQuota(event), "Could not report account usage.");
        return;
      }
      if (event.type === "session.closed") {
        const quota = quotas.get(event.sessionId);
        if (quota) {
          quotas.delete(event.sessionId);
          outside.run(
            reportQuota({ ...quota.event, snapshot: null }),
            "Could not clear account usage.",
          );
        }
        outside.run(
          Effect.sync(() => compacting.delete(event.sessionId)),
          "Could not clear context compaction.",
        );
      }
      let state = event.turnId ? live.get(event.turnId) : undefined;
      if (event.turnId) {
        if (!state || state.sessionId !== event.sessionId) return;
        if (event.generation !== null && event.generation !== state.generation) return;
      } else if (event.type === "session.closed") {
        state = [...live.values()].find((entry) => entry.sessionId === event.sessionId);
      } else if (event.type === "text") {
        outside.run(noteOutside(event), "Could not record agent output.");
        return;
      }
      // A compaction can span turn and session scopes. Keep its lifecycle on one chain so a
      // terminal session event cannot overtake an in-progress event still being persisted.
      if (event.type === "compaction") {
        outside.run(noteOutside(event, state), "Could not record context compaction.");
        return;
      }
      if (state) state.events.run(handle(state, event), "Could not record an agent event.");
    },
    append,
    progress,
    end,
  };
}
export type TurnExecutor = ReturnType<typeof createTurnExecutor>;

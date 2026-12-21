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
import {
  type HarnessCommand,
  type HarnessEvent,
  type HarnessFolder,
  type TurnResult,
  type Usage,
} from "@substrate/contracts/harness-runtime";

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
import type { LiveTurn, RuntimeContext } from "./context.ts";
import {
  classifyFailure,
  nativeDatabaseLocked,
  nativeStorageFailure,
  retryDelayMs,
  type AgentWorkFailure,
} from "./failures.ts";
import { MemoryBudget, MemoryBudgetError } from "./memory/budget.ts";
import { excludePrivateMemory, prepareMemoryChanges, scopedSnapshot } from "./memory/memory.ts";
import { prepareReflection } from "./memory/reflection.ts";
import { memoryQuery } from "./memory/relevance.ts";
import type { RequestBridge } from "./requests.ts";
import { inaccessibleItems, sourceRequest } from "./source-check.ts";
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

function folderOf(session: HostTurn["session"]): HarnessFolder {
  if (session.kind === "memory") return { keeper: true };
  return "main";
}

type InterruptResult = "sent" | "gone" | "failed";
type TurnRef = Pick<LiveTurn, "turnId" | "attempt" | "sessionId" | "userAgentId" | "handoff">;

const refOf = (turn: HostTurn["turn"]): TurnRef => ({
  turnId: turn.id,
  attempt: turn.attempt,
  sessionId: turn.sessionId,
  userAgentId: turn.userAgentId,
  handoff: turn.handoff,
});

interface PendingReport {
  cancel: () => void;
  activity?: string;
  usage?: Usage;
  consumed: Set<string>;
}

export function createTurnExecutor(
  context: RuntimeContext,
  deps: {
    requests: RequestBridge;
    /** How many host cycles have read the live turns so far. */
    cycles: () => number;
    work: RuntimeWork;
    schedule: (task: Effect.Effect<void>) => () => void;
  },
) {
  const live = new Map<string, LiveTurn>();
  const starting = new Map<string, HostTurn["turn"]>();
  const newerAttempt = new Set<string>();
  const ending = new Set<string>();
  const heldSessions = new Set<string>();
  const compacting = new Map<string, { userAgentId?: string; ids: Set<string> }>();
  const backoff = new Map<string, { attempts: number; since: number }>();
  const waitUntil = new Map<string, number>();
  const stopRequests = new Map<string, TurnInterruption>();
  const unreported = new Map<string, { attempt: number; input: HostFinish }>();
  const reports = new Map<string, PendingReport>();
  const keeperTurns = new Set<string>();
  let synchronized = false;
  const org = context.organizationId;

  const append = (turn: TurnContext, events: NewTurnEvent[]) =>
    runtimeCall(() => context.store.events.append(org, turn, events, context.now()));

  const closeNative = (sessionId: string) =>
    runtimeCall(() =>
      context.harness.execute({ type: "close", organizationId: org, sessionId }),
    ).pipe(Effect.ignore);

  const progress = Effect.fnUntraced(function* (state: TurnContext, input: HostProgress) {
    const status = yield* Effect.result(
      runtimeCall(() => context.host.progress(org, state.turnId, input)),
    );
    if (Result.isSuccess(status)) {
      if (status.success === "stopping") context.changed({});
    } else {
      const failure = classifyFailure(status.failure);
      if (failure.kind === "definitive" || failure.kind === "released") context.changed({});
    }
  });

  const flush = Effect.fnUntraced(function* (state: LiveTurn) {
    const pending = reports.get(state.turnId);
    if (!pending) return;
    reports.delete(state.turnId);
    pending.cancel();
    const input: HostProgress = { attempt: state.attempt, consumedItemIds: [...pending.consumed] };
    if (pending.activity !== undefined) input.activity = pending.activity;
    if (pending.usage) input.usage = pending.usage;
    yield* progress(state, input);
  });

  function report(
    state: LiveTurn,
    fields: { activity?: string; usage?: Usage; consumed?: string },
  ) {
    let pending = reports.get(state.turnId);
    if (!pending) {
      const created: PendingReport = { cancel: () => {}, consumed: new Set() };
      created.cancel = context.later(() => {
        if (reports.get(state.turnId) === created && live.get(state.turnId) === state)
          return flush(state);
      }, reportDelayMs);
      reports.set(state.turnId, created);
      pending = created;
    }
    if (fields.activity !== undefined) pending.activity = fields.activity;
    if (fields.usage) pending.usage = fields.usage;
    if (fields.consumed) pending.consumed.add(fields.consumed);
  }

  const reportEnd = Effect.fn("agentHost.reportEnd")(function* (
    turn: TurnContext,
    input: HostFinish,
  ) {
    const result = yield* Effect.result(
      runtimeCall(() => context.host.finish(org, turn.turnId, input)),
    );
    if (Result.isSuccess(result)) {
      unreported.delete(turn.turnId);
      return result.success;
    } else {
      const failure = classifyFailure(result.failure);
      if (failure.kind === "outage" || failure.kind === "transient")
        unreported.set(turn.turnId, { attempt: turn.attempt, input });
      else unreported.delete(turn.turnId);
      context.log("Could not report the end of an agent turn.");
      return null;
    }
  });

  const recordUnstartedKeeperEnd = Effect.fnUntraced(function* (
    turn: TurnRef,
    status: HostFinish["status"],
  ) {
    if (!keeperTurns.has(turn.turnId)) return;
    const runs = yield* runtimeCall(() => context.store.turnRuns.forTurn(org, turn.turnId));
    if (!runs.some((run) => run.attempt === turn.attempt)) {
      const native = yield* runtimeCall(() =>
        context.store.nativeSessions.get(org, turn.sessionId),
      );
      yield* runtimeCall(() =>
        context.store.turnRuns.begin(
          org,
          {
            turnId: turn.turnId,
            attempt: turn.attempt,
            sessionId: turn.sessionId,
            userAgentId: turn.userAgentId,
            epoch: native?.epoch ?? 0,
            envelope: renderEnvelope({
              time: new Date(context.now()).toISOString(),
              session: "memory",
              kind: "unattended",
              attempt: turn.attempt,
              changes: [],
              items: [],
              resume: null,
            }),
            prefixHash: sha256(""),
          },
          context.now(),
        ),
      );
    }
    yield* append(turn, [{ kind: "turn_finished", data: { status, outcome: null } }]);
  });

  const needsAttention = Effect.fn("agentHost.needsAttention")(function* (
    turn: TurnRef,
    reason: TurnAttentionReason,
    error: string,
  ) {
    const state = live.get(turn.turnId);
    if (state) Deferred.doneUnsafe(state.ended, Effect.void);
    live.delete(turn.turnId);
    yield* deps.requests.closeTurn(turn.turnId);
    if (turn.handoff || keeperTurns.has(turn.turnId)) {
      yield* closeNative(turn.sessionId);
      yield* reportEnd(turn, { attempt: turn.attempt, status: "failed", error });
      yield* recordUnstartedKeeperEnd(turn, "failed");
      yield* runtimeCall(() =>
        context.store.nativeSessions.rotate(org, turn.sessionId, context.now()),
      );
    } else
      yield* reportEnd(turn, {
        attempt: turn.attempt,
        status: "needs_attention",
        attentionReason: reason,
        error,
      });
    context.changed({ userAgentId: turn.userAgentId, turnId: turn.turnId });
    keeperTurns.delete(turn.turnId);
  });

  const endUnstarted = Effect.fnUntraced(function* (turn: TurnRef, interruption: TurnInterruption) {
    stopRequests.delete(turn.turnId);
    yield* reportEnd(turn, {
      attempt: turn.attempt,
      status: endedStatus(interruption),
      interruption,
    });
    yield* recordUnstartedKeeperEnd(turn, endedStatus(interruption));
    keeperTurns.delete(turn.turnId);
    context.changed({ userAgentId: turn.userAgentId, turnId: turn.turnId });
  });

  const retryLater = Effect.fn("agentHost.retryLater")(function* (
    turn: TurnRef,
    cause: unknown,
    exhaustedMessage?: string,
  ) {
    const state = live.get(turn.turnId);
    if (state) return yield* lostNative(state, { close: true });
    synchronized = false;
    const failure = classifyFailure(cause);
    const now = context.now();
    const previous = backoff.get(turn.sessionId);
    const failures = { attempts: (previous?.attempts ?? 0) + 1, since: previous?.since ?? now };
    backoff.set(turn.sessionId, failures);
    if (
      (exhaustedMessage !== undefined || failure.kind !== "outage") &&
      (failures.attempts > unknownFailureRetries || now - failures.since >= unknownFailureWindowMs)
    ) {
      backoff.delete(turn.sessionId);
      return yield* needsAttention(
        turn,
        "failed",
        exhaustedMessage ?? "The agent's work could not start. Try again.",
      );
    }
    const retryAfterSeconds =
      failure.kind === "outage" || failure.kind === "transient" ? failure.retryAfterSeconds : 0;
    const delay = yield* retryDelayMs(failures.attempts, retryAfterSeconds);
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
      return {
        value: native.prefix,
        policyVersion: native.policyVersion ?? POLICY_VERSION,
        workspace: native.workspace,
      };
    const enabledApps = context.enabledApps
      ? yield* runtimeCall(() => context.enabledApps!())
      : undefined;
    const value = managedPrefix({
      agentName: agent.name,
      agentId: native.userAgentId,
      organizationId: org,
      enabledApps: enabledApps && agentApps(enabledApps, agent),
      profileEntries: (yield* profileAndNotes).filter((entry) => entry.scope.kind === "profile"),
    });
    const workspace = native.prefix
      ? native.workspace
      : yield* runtimeCall(() => context.store.workspaces.get(org, native.userAgentId));
    if (isolated) return { value, policyVersion: POLICY_VERSION, workspace };
    yield* runtimeCall(() =>
      context.store.nativeSessions.setPrefix(
        org,
        native.sessionId,
        { prefix: value, policyVersion: POLICY_VERSION, workspace },
        context.now(),
      ),
    );
    return { value, policyVersion: POLICY_VERSION, workspace };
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
    if (!reset && unsafeSharedContext) {
      yield* closeNative(session.id);
      yield* runtimeCall(() => context.store.nativeSessions.rotate(org, session.id, now));
      return (yield* runtimeCall(() => context.store.nativeSessions.get(org, session.id)))!;
    }
    if (!reset && (!native.rotation || turn.handoff)) return native;
    yield* closeNative(session.id);
    if (reset)
      yield* runtimeCall(() =>
        context.store.nativeSessions.applyReset(org, session.id, session.resetGeneration, now),
      );
    else yield* runtimeCall(() => context.store.nativeSessions.rotate(org, session.id, now));
    return (yield* runtimeCall(() => context.store.nativeSessions.get(org, session.id)))!;
  });

  const newest = (messages: { createdAt: string }[]) =>
    messages.reduce<string | null>(
      (latest, message) =>
        latest === null || Date.parse(message.createdAt) > Date.parse(latest)
          ? message.createdAt
          : latest,
      null,
    );

  const input = Effect.fn("agentHost.input")(function* (
    hostTurn: HostTurn,
    native: NativeSessionRow,
    instructions: string,
  ) {
    const { turn, session } = hostTurn;
    const batch = hostTurn.items.filter((item) => !item.steered && item.status === "submitted");
    const sources = yield* runtimeCall(() => context.server.sources(org, sourceRequest(batch)));
    const messages = new Map(sources.messages.map((message) => [message.id, message]));
    const inaccessible = inaccessibleItems(batch, sources);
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
    const reflection =
      session.kind === "memory" ? yield* prepareReflection(context, hostTurn, instructions) : null;
    if (reflection) for (const item of items) item.body = reflection.text;
    let threadSeenAt: string | null = null;
    if (
      (session.kind === "thread" || session.kind === "dm") &&
      !turn.handoff &&
      session.origin?.threadId
    ) {
      const { conversationId, threadId } = session.origin;
      const page = yield* runtimeCall(() =>
        context.server.threadMessages(org, conversationId, threadId),
      );
      // The native session already holds what the epoch saw: add only newer messages.
      const cursor = native.threadCursor === null ? null : Date.parse(native.threadCursor);
      const fresh =
        cursor === null
          ? [threadId, ...page.map((message) => message.id)]
          : page
              .filter((message) => Date.parse(message.createdAt) > cursor)
              .map((message) => message.id);
      const ids = [...new Set(fresh)].filter((id) => !messages.has(id));
      const snapshot = yield* runtimeCall(() => context.server.sources(org, ids));
      for (const message of snapshot.messages) messages.set(message.id, message);
      items.unshift(...snapshot.messages.map(threadContextItem));
      // Thread messages are context, not sources: the turn is placed under its own inputs.
      threadSeenAt = newest([
        ...page,
        ...snapshot.messages,
        ...sources.messages.filter(
          (message) => message.threadId === threadId || message.id === threadId,
        ),
      ]);
    }
    return { sources, messages, inaccessible, remaining, items, threadSeenAt, reflection };
  });

  const start = Effect.fn("agentHost.start")(function* (hostTurn: HostTurn) {
    const { turn, session } = hostTurn;
    const ref = refOf(turn);
    const cyclesAtLaunch = deps.cycles();
    const lookup = runtimeCall(() => context.agents.get(turn.userAgentId));
    const found = yield* Effect.result(
      Effect.gen(function* () {
        const agent = yield* lookup;
        if (!agent?.enabled) {
          context.agents.invalidate();
          return yield* lookup;
        }
        return agent;
      }),
    );
    if (Result.isFailure(found)) return yield* retryLater(ref, found.failure);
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
    const main = session.kind !== "memory";
    if (session.kind === "memory") {
      yield* closeNative(session.id);
      yield* runtimeCall(() => context.store.nativeSessions.rotate(org, session.id, context.now()));
      Object.assign(
        native,
        (yield* runtimeCall(() => context.store.nativeSessions.get(org, session.id)))!,
      );
    }
    const batch = yield* Effect.result(
      input(hostTurn, isolated ? { ...native, threadCursor: null } : native, agent.instructions),
    );
    if (Result.isFailure(batch)) return yield* retryLater(ref, batch.failure);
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
      const previous = (yield* runtimeCall(() => context.store.turnRuns.forTurn(org, id))).at(-1);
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
        ? { value: "", policyVersion: POLICY_VERSION, workspace: null }
        : yield* prefix(native, agent, turn.handoff, isolated, profileAndNotes);
    let memoryCursor = null;
    if (!isolated) {
      const previous = yield* runtimeCall(() =>
        context.store.turnRuns.firstMemoryCursor(org, turn.id),
      );
      memoryCursor = previous ? previous.memoryCursor : native.memoryCursor;
    }
    const prepared = yield* Effect.result(
      Effect.gen(function* () {
        if (!main) return [];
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
      return yield* retryLater(ref, error);
    }
    const envelope = renderEnvelope({
      time: new Date(context.now()).toISOString(),
      local: localTime(context.now()),
      session: session.kind,
      kind: turn.kind,
      attempt: turn.attempt,
      changes: [...(isolated ? [] : yield* changes(native, turn.handoff)), ...prepared.success],
      items: loaded.items,
      resume,
    });
    synchronized ||= yield* Effect.isSuccess(runtimeCall(() => context.harness.synchronize()));
    const stop = stopRequests.get(turn.id);
    if (stop) return yield* endUnstarted(ref, stop);
    // The start records the sources of a turn that runs, so no progress post follows it.
    const sourceMessages = loaded.sources.messages.map((message) => ({
      messageId: message.id,
      conversationId: message.conversationId,
      threadId: message.threadId,
      createdAt: message.createdAt,
    }));
    const start: Parameters<typeof context.host.start>[2] = {
      attempt: turn.attempt,
      droppedItemIds: loaded.inaccessible.map((item) => item.id),
    };
    if (sourceMessages.length) start.sourceMessages = sourceMessages;
    const admission = yield* Effect.result(
      runtimeCall(() => context.host.start(org, turn.id, start)),
    );
    if (Result.isFailure(admission)) {
      if (classifyFailure(admission.failure).kind === "released") return context.changed({});
      return yield* retryLater(ref, admission.failure);
    }
    const status = admission.success;
    if (status === "stopping") return yield* endUnstarted(ref, turn.interruption ?? "stop");
    if (status !== "running" && status !== "waiting") {
      context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
      return;
    }
    yield* runtimeCall(() =>
      context.store.turnRuns.begin(
        org,
        {
          turnId: turn.id,
          attempt: turn.attempt,
          sessionId: session.id,
          userAgentId: turn.userAgentId,
          epoch: native.epoch,
          envelope,
          prefixHash: sha256(managed.value),
          memoryCursor,
        },
        context.now(),
      ),
    );
    const laterEpoch = native.epoch > 0;
    const requireResume =
      Boolean(native.nativeSessionId) && (laterEpoch || turn.handoff || recovery);
    const open: Extract<HarnessCommand, { type: "open" }> = {
      type: "open",
      organizationId: org,
      sessionId: session.id,
      agentId: session.userAgentId,
      folder: folderOf(session),
      epoch: native.epoch,
      requireResume: !isolated && requireResume,
      prefix: managed.value,
      mcpServers:
        session.kind === "memory" || turn.handoff
          ? []
          : yield* runtimeCall(() =>
              context.store.mcpConnections.forAgent(org, session.userAgentId),
            ),
    };
    if (main && !turn.handoff && managed.workspace) open.workspace = managed.workspace;
    if (!isolated && native.nativeSessionId) open.nativeSessionId = native.nativeSessionId;
    if (!context.transportAvailable()) return;
    const connection = yield* Effect.result(
      Effect.gen(function* () {
        // Omitting the resume ID alone still lets the worker reuse an idle session.
        if (isolated && main)
          yield* runtimeCall(() =>
            context.harness.execute({
              type: "close",
              organizationId: org,
              sessionId: session.id,
            }),
          );
        return yield* runtimeCall(() => context.harness.execute(open));
      }),
    );
    if (Result.isFailure(connection)) {
      const error = connection.failure;
      const failure = classifyFailure(error);
      const native = error instanceof RuntimeWorkError ? error.cause : error;
      if (
        native instanceof Error &&
        nativeDatabaseLocked(native.message) &&
        (!failure.code || failure.code === "native-request" || failure.code.startsWith("SQLITE_"))
      ) {
        // No prompt submitted. Use bounded startup backoff, never replay a live turn.
        return yield* retryLater(
          ref,
          error,
          "The agent runtime database stayed locked. Wait for other work to finish, then try again.",
        );
      }
      if (failure.code === "resume-failed")
        return yield* needsAttention(
          ref,
          "resume_failed",
          "The agent's previous session could not resume.",
        );
      if (failure.kind === "outage" || failure.kind === "transient")
        return yield* retryLater(ref, error);
      if (failure.code === "invalid-workspace")
        return yield* needsAttention(
          ref,
          "failed",
          "The agent's working folder is missing or can't be used. Choose another in its settings.",
        );
      return yield* needsAttention(
        ref,
        "failed",
        "The agent could not start. Check its harness setup.",
      );
    }
    const opened = connection.success;
    if (!isolated && session.kind !== "memory" && opened.nativeSessionId !== native.nativeSessionId)
      yield* runtimeCall(() =>
        context.store.nativeSessions.opened(
          org,
          session.id,
          // prefix() already stored managed.value and its policy version for this epoch.
          { nativeSessionId: opened.nativeSessionId },
          context.now(),
        ),
      );
    const stopped = stopRequests.get(turn.id);
    if (stopped) return yield* endUnstarted(ref, stopped);
    const place = session.destination ?? session.origin;
    const state: LiveTurn = {
      ...ref,
      session,
      folderKey: turn.folderKey,
      harness: agent.harness,
      kind: turn.kind,
      isolated,
      ownerRecovery,
      generation: turn.generation,
      autoContinue: turn.autoContinue,
      ownerDm:
        session.kind === "dm" &&
        loaded.remaining.some((item) => {
          if (item.sourceRef.source !== "owner_message") return false;
          const source = loaded.messages.get(item.sourceRef.messageId);
          return (
            source?.conversationKind === "dm" &&
            source.author.kind === "owner" &&
            source.conversationId === session.origin?.conversationId
          );
        }),
      epoch: native.epoch,
      capabilities: opened.capabilities,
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
      reflection: loaded.reflection
        ? {
            through: loaded.reflection.through,
            entries: loaded.reflection.entries,
            sources: loaded.reflection.sources,
            private: loaded.reflection.private,
            committed: loaded.reflection.committed,
          }
        : null,
      events: deps.work.serial(),
      ended: Deferred.makeUnsafe<void>(),
    };
    if (!state.reflection?.committed && !context.transportAvailable()) return;
    live.set(turn.id, state);
    if (state.reflection?.committed) return yield* finish(state, { status: "completed" });
    const submitted = yield* Effect.result(
      runtimeCall(() =>
        context.harness.execute({
          type: "turn",
          organizationId: org,
          sessionId: session.id,
          turnId: turn.id,
          generation: turn.generation,
          mode: turn.kind,
          input: {
            inputIds: loaded.remaining.map((item) => item.id),
            text: envelope,
            submissionId: `${turn.id}:${turn.attempt}`,
            awaitFollowUp: needsReply(state),
          },
          context: {
            turnId: turn.id,
            attempt: turn.attempt,
            localTools: availableLocalTools(state),
            managedTools: state.session.kind !== "memory" && !state.handoff,
          },
        }),
      ),
    );
    if (Result.isFailure(submitted)) {
      if (live.get(turn.id) !== state) return;
      yield* state.events.drain;
      if (live.get(turn.id) !== state) return;
      const failure = classifyFailure(submitted.failure);
      if (failure.kind === "outage" || failure.kind === "transient")
        return yield* lostNative(state, { close: true });
      return yield* needsAttention(ref, "failed", "The agent's turn could not start.");
    }
    if (live.get(turn.id) !== state) return;
    backoff.delete(session.id);
    if (main && !isolated)
      yield* runtimeCall(() =>
        context.store.nativeSessions.advanceMemoryCursor(org, session.id, memoryAt, context.now()),
      );
    if (!isolated && unreadPolicy(native, turn.handoff) !== null)
      yield* runtimeCall(() =>
        context.store.nativeSessions.readPolicyChanges(
          org,
          session.id,
          POLICY_VERSION,
          context.now(),
        ),
      );
    const seenAt = loaded.threadSeenAt;
    if (!isolated && seenAt)
      yield* runtimeCall(() =>
        context.store.nativeSessions.advanceThreadCursor(org, session.id, seenAt, context.now()),
      );
    const late = stopRequests.get(turn.id);
    if (late) {
      stopRequests.delete(turn.id);
      yield* requestStop(turn.id, late);
    }
    // A cycle that read the live turns while this one started could not steer into it: run
    // another. Without one, nothing for this turn waits, and hints bring what comes later.
    if (deps.cycles() !== cyclesAtLaunch)
      context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
    else context.progressed({ userAgentId: turn.userAgentId, turnId: turn.id });
  });

  function finishedStatus(state: LiveTurn, result: TurnResult): HostFinish["status"] {
    if (state.stopping) return endedStatus(state.stopping);
    if (result.status === "completed" && state.reflection && !state.reflection.committed)
      return "failed";
    if (result.status === "completed") return "completed";
    if (result.status === "failed")
      return state.handoff || state.session.kind === "memory" ? "failed" : "needs_attention";
    return endedStatus(state.stopping);
  }

  const finish = Effect.fn("agentHost.finish")(function* (
    state: LiveTurn,
    result: TurnResult,
    options: { resume?: string } = {},
  ) {
    if (live.get(state.turnId) !== state) return;
    live.delete(state.turnId);
    Deferred.doneUnsafe(state.ended, Effect.void);
    ending.add(state.turnId);
    yield* finishLive(state, result, options).pipe(
      Effect.ensuring(Effect.sync(() => ending.delete(state.turnId))),
    );
  });

  function attentionReason(result: TurnResult): TurnAttentionReason {
    return result.stopReason === "refusal" ? "refused" : "failed";
  }

  const finishLive = Effect.fnUntraced(function* (
    state: LiveTurn,
    result: TurnResult,
    options: { resume?: string },
  ) {
    const status = finishedStatus(state, result);
    const storageFailure =
      status === "needs_attention" && result.status === "failed" && result.error
        ? nativeStorageFailure(result.error)
        : undefined;
    const capacity =
      status === "failed" && !state.reflection?.committed ? state.reflection?.capacity : undefined;
    const usage = result.usage ?? state.usage;
    const pending = reports.get(state.turnId);
    pending?.cancel();
    reports.delete(state.turnId);
    yield* deps.requests.closeTurn(state.turnId);
    if (state.isolated || state.handoff || state.session.kind === "memory")
      yield* closeNative(state.sessionId);
    const note = state.handoff ? null : interruptionNote(state.stopping);
    const resume = options.resume ?? note;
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
      attentionReason: status === "needs_attention" ? attentionReason(result) : null,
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
    const completed = status === "completed" && !state.handoff && state.session.kind !== "memory";
    if (completed) heldSessions.add(state.sessionId);
    const recorded = yield* Effect.gen(function* () {
      const finished = state.released ? null : yield* reportEnd(state, input);
      // Keep the unfinished attempt and its tool evidence for server-authoritative recovery.
      // A rejected finish is not proof that the server ended this attempt.
      if (!finished && !context.transportAvailable()) return;
      const ended: TurnEventData["turn_finished"] = {
        status: finished?.status ?? status,
        outcome: input.outcome ?? null,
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
      yield* append(state, events).pipe(Effect.ignore);
      if (state.session.kind === "memory") {
        yield* runtimeCall(() =>
          context.store.nativeSessions.rotate(org, state.sessionId, context.now()),
        );
      } else if (state.handoff)
        yield* runtimeCall(() =>
          context.store.nativeSessions.rotate(org, state.sessionId, context.now()),
        );
      else if (completed && finished?.status !== "needs_attention") {
        yield* runtimeCall(() =>
          context.store.nativeSessions.countTurn(org, state.sessionId, context.now()),
        );
      }
      return true;
    }).pipe(Effect.ensuring(Effect.sync(() => heldSessions.delete(state.sessionId))));
    if (!recorded) return;
    context.changed({ userAgentId: state.userAgentId, turnId: state.turnId });
    keeperTurns.delete(state.turnId);
  });

  const recover = Effect.fn("agentHost.recover")(function* (
    turn: Pick<TurnRef, "turnId" | "attempt" | "userAgentId">,
  ) {
    yield* deps.requests
      .closeOrphans(turn)
      .pipe(Effect.catch(() => Effect.sync(() => context.log("Could not close agent requests."))));
    const unfinished = yield* runtimeCall(() => context.store.events.unfinishedTools(org, turn));
    yield* runtimeCall(() =>
      context.host.recover(org, turn.turnId, {
        attempt: turn.attempt,
        unfinishedTool: unfinished.titles.length > 0,
        unfinishedToolReplayable: unfinished.replayable,
      }),
    ).pipe(Effect.catch(() => Effect.sync(() => context.log("Could not recover an agent turn."))));
  });

  const lostNative = Effect.fn("agentHost.lostNative")(function* (
    state: LiveTurn,
    options: { close?: boolean } = {},
  ) {
    if (live.get(state.turnId) !== state) return;
    live.delete(state.turnId);
    Deferred.doneUnsafe(state.ended, Effect.void);
    synchronized = false;
    ending.add(state.turnId);
    yield* Effect.gen(function* () {
      if (options.close) yield* closeNative(state.sessionId);
      if (state.stopping || state.released) yield* finishLive(state, { status: "interrupted" }, {});
      else {
        yield* flush(state);
        yield* deps.requests.closeTurn(state.turnId, "orphaned");
        yield* recover(state);
      }
    }).pipe(Effect.ensuring(Effect.sync(() => ending.delete(state.turnId))));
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
    if (live.get(state.turnId) !== state || !needsReply(state)) return;
    yield* closeNative(state.sessionId);
    yield* finish(state, { status: "failed", error: "Timed out waiting for the agent's reply." });
  });

  const nudgeUnsentAnswer = Effect.fnUntraced(function* (state: LiveTurn) {
    if (state.nudged || !context.transportAvailable()) return false;
    state.nudged = true;
    context.log("Resuming an unanswered owner request.");
    const started = yield* Effect.isSuccess(
      runtimeCall(() =>
        context.harness.execute({
          type: "turn",
          organizationId: org,
          sessionId: state.sessionId,
          turnId: state.turnId,
          generation: state.generation,
          mode: state.kind,
          input: {
            inputIds: state.items.map((item) => item.id),
            text: unsentAnswerNudge,
            awaitFollowUp: needsReply(state),
          },
          context: {
            turnId: state.turnId,
            attempt: state.attempt,
            localTools: availableLocalTools(state),
            managedTools: state.session.kind !== "memory" && !state.handoff,
          },
        }),
      ),
    );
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
        report(state, { activity: event.title.slice(0, agentActivityMaxLength) });
        context.progressed({ turnId: state.turnId });
        return;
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
          report(state, { activity: event.title.slice(0, agentActivityMaxLength) });
        }
        context.progressed({ turnId: state.turnId });
        return;
      }
      case "plan.updated":
        yield* append(state, [{ kind: "plan", data: { plan: event.plan } }]);
        context.progressed({ turnId: state.turnId });
        return;
      case "request.opened":
        yield* deps.requests.opened(state, event);
        return;
      case "request.closed":
        yield* deps.requests.withdrawn(state, event.requestId);
        return;
      case "input.consumed":
        state.consumed.add(event.inputId);
        yield* append(state, [{ kind: "input_consumed", data: { inputId: event.inputId } }]);
        if (state.steered.has(event.inputId)) report(state, { consumed: event.inputId });
        context.progressed({ turnId: state.turnId });
        return;
      case "usage.updated":
        // Owner decision D9: no row per update; turn_finished keeps the attempt's last usage.
        state.usage = event.usage;
        report(state, { usage: event.usage });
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
    turnId: string,
  ): Effect.fn.Return<InterruptResult> {
    const state = live.get(turnId);
    if (!state) return "gone";
    return yield* runtimeCall(() =>
      context.harness.execute({
        type: "interrupt",
        organizationId: org,
        sessionId: state.sessionId,
        turnId,
      }),
    ).pipe(
      Effect.map((receipt): InterruptResult => {
        state.stillQueued.push(...(receipt.stillQueuedInputIds ?? []));
        return "sent";
      }),
      Effect.catch((error) =>
        Effect.succeed<InterruptResult>(
          classifyFailure(error).code === "no-live-turn" ? "gone" : "failed",
        ),
      ),
      Effect.raceFirst(Deferred.await(state.ended).pipe(Effect.as<InterruptResult>("gone"))),
    );
  });

  const abandon = Effect.fnUntraced(function* (turnId: string, result: TurnResult) {
    const state = live.get(turnId);
    if (state) yield* finish(state, result);
  });

  const closeSessions = Effect.fn("agentHost.closeSessions")(function* (states: LiveTurn[]) {
    for (const state of states) yield* closeNative(state.sessionId);
  });

  const interruptAndCloseSessions = Effect.fn("agentHost.interruptAndCloseSessions")(function* (
    states: LiveTurn[],
  ) {
    for (const state of states) {
      yield* interrupt(state.turnId);
      yield* closeNative(state.sessionId);
    }
  });

  const end = Effect.fn("agentHost.end")(function* (
    turnIds: string[],
    interruption: TurnInterruption,
    stopNative: (
      states: LiveTurn[],
    ) => Effect.Effect<void, RuntimeWorkError | AgentWorkFailure> = closeSessions,
  ) {
    const states = turnIds.flatMap((turnId) => {
      const state = live.get(turnId);
      return state ? [state] : [];
    });
    for (const state of states) state.stopping ??= interruption;
    yield* stopNative(states);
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
              if (live.get(state.turnId) === state) expire();
            }),
        }),
      ),
    );
  }

  const requestStop = Effect.fn("agentHost.requestStop")(function* (
    turnId: string,
    interruption: TurnInterruption,
  ) {
    const state = live.get(turnId);
    if (!state) {
      if (starting.has(turnId)) stopRequests.set(turnId, interruption);
      return;
    }
    if (state.stopping) {
      if (state.stopping === "owner" && interruption === "stop") state.stopping = interruption;
      return;
    }
    state.stopping = interruption;
    const cancel = scheduleDeadline(state, stopTimeoutMs, () => {
      if (context.transportAvailable())
        deps.work.fork(end([turnId], interruption), "Could not end a stopped agent turn.");
    });
    if ((yield* interrupt(turnId)) === "gone") {
      cancel();
      yield* abandon(turnId, { status: "interrupted" });
    }
  });

  function launch(hostTurn: HostTurn) {
    if (!context.transportAvailable()) return;
    const id = hostTurn.turn.id;
    if (hostTurn.session.kind === "memory") keeperTurns.add(id);
    starting.set(id, hostTurn.turn);
    deps.work.fork(
      start(hostTurn).pipe(
        Effect.catchCause(() =>
          needsAttention(refOf(hostTurn.turn), "failed", "The agent could not start."),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            starting.delete(id);
            stopRequests.delete(id);
            if (newerAttempt.delete(id)) context.changed({});
          }),
        ),
      ),
      "Could not start an agent turn.",
    );
  }

  return {
    markStopping(interruption: TurnInterruption) {
      for (const state of live.values()) state.stopping ??= interruption;
      for (const turnId of starting.keys()) stopRequests.set(turnId, interruption);
    },
    busy(agentId: string) {
      return (
        [...starting.values()].some((turn) => turn.userAgentId === agentId) ||
        [...live.values()].some((turn) => turn.userAgentId === agentId) ||
        [...compacting.values()].some((session) => session.userAgentId === agentId)
      );
    },
    live,
    busySessionIds() {
      return [
        ...new Set([
          ...heldSessions,
          ...compacting.keys(),
          ...[...live.values()].map((turn) => turn.sessionId),
          ...[...starting.values()].map((turn) => turn.sessionId),
        ]),
      ];
    },
    closeNative,
    unsynchronize() {
      synchronized = false;
    },
    reconcile: Effect.fn("agentHost.reconcile")(function* (turns: HostTurn[]) {
      const now = context.now();
      const byId = new Map(turns.map((entry) => [entry.turn.id, entry.turn]));
      const failed = () => context.log("Could not end an agent turn.");
      for (const state of live.values()) {
        const turn = byId.get(state.turnId);
        if (!turn || turn.attempt !== state.attempt) {
          state.released = true;
          yield* end([state.turnId], "moved", interruptAndCloseSessions).pipe(
            Effect.catch(() => Effect.sync(failed)),
          );
        } else if (turn.status === "stopping")
          deps.work.fork(
            requestStop(state.turnId, turn.interruption ?? "stop"),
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
          if (turn.status === "stopping") stopRequests.set(turn.id, turn.interruption ?? "stop");
          if (startingTurn.attempt !== turn.attempt) newerAttempt.add(turn.id);
          continue;
        }
        const kept = waitUntil.get(turn.id);
        if (kept !== undefined && kept > now) continue;
        waitUntil.delete(turn.id);
        if (turn.status === "assigned" || kept !== undefined) launch(hostTurn);
        else {
          ending.add(turn.id);
          yield* recover(refOf(turn)).pipe(
            Effect.ensuring(Effect.sync(() => ending.delete(turn.id))),
          );
          context.changed({ userAgentId: turn.userAgentId, turnId: turn.id });
        }
      }
    }),
    reportEnds: Effect.fnUntraced(function* () {
      for (const [turnId, { attempt, input }] of unreported)
        yield* reportEnd({ turnId, attempt }, input);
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
      // A compaction can span turn and session scopes. Keep its lifecycle on one chain so a
      // terminal session event cannot overtake an in-progress event still being persisted.
      if (event.type === "compaction") {
        const state = event.turnId ? live.get(event.turnId) : undefined;
        if (
          event.turnId &&
          (!state ||
            state.sessionId !== event.sessionId ||
            (event.generation !== null && event.generation !== state.generation))
        )
          return;
        outside.run(noteOutside(event, state), "Could not record context compaction.");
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
      let state: LiveTurn | undefined;
      if (event.turnId) state = live.get(event.turnId);
      else if (event.type === "session.closed")
        state = [...live.values()].find((entry) => entry.sessionId === event.sessionId);
      else if (event.type === "text") {
        outside.run(noteOutside(event), "Could not record agent output.");
        return;
      }
      if (!state || state.sessionId !== event.sessionId) return;
      if (event.turnId && event.generation !== null && event.generation !== state.generation)
        return;
      const target = state;
      target.events.run(handle(target, event), "Could not record an agent event.");
    },
    append,
    progress,
    flush,
    requestStop,
    end,
  };
}
export type TurnExecutor = ReturnType<typeof createTurnExecutor>;

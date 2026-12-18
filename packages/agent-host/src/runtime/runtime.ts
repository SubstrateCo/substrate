import { turnRunView } from "@substrate/client-storage/agent-work";
import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import type { MemoryOperation } from "@substrate/contracts/agent-work";
import { turnEventsPageSize, type AgentHomedHere } from "@substrate/contracts/agent-work/desktop";
import type { HarnessEvent } from "@substrate/contracts/harness-runtime";

import type { ChangeSink, RuntimeTimers } from "../ports.ts";
import { createLocalTools } from "../tools/local-tools.ts";
import { outputView, toolOutputs } from "../turns/tool-results.ts";
import type { RuntimeContext } from "./context.ts";
import { createRuntimeCycle } from "./cycle.ts";
import { createEpochs } from "./epochs.ts";
import { createInputReceipts } from "./input-receipts.ts";
import { createMemoryCleanup } from "./memory/cleanup.ts";
import { createReflection } from "./memory/reflection.ts";
import { createRequestBridge } from "./requests.ts";
import { createSteering } from "./steering.ts";
import { createRuntimeClock, createRuntimeTimers } from "./timers.ts";
import { createTurnExecutor } from "./turn-executor.ts";
import { createRuntimeWork, runtimeCall, runRuntime, RuntimeWorkError } from "./work.ts";
import { Effect, Fiber } from "effect";

const cycleIntervalMs = 30_000;
/**
 * An idle host whose realtime connection is live wakes on hints and at the time the next queued
 * item becomes available. This slow cycle only backs them up.
 */
const idleBackstopMs = 5 * 60_000;
/**
 * A live turn or an awaited answer with live realtime: stops, moves, steering input and answers
 * all send hints, and the heartbeat renews leases. This cycle only backs up a lost hint.
 */
const liveBackstopMs = 2 * 60_000;
const hintWindowMs = 300;

export function createAgentWorkRuntime(
  base: Omit<RuntimeContext, "changed" | "progressed" | "later">,
  options: RuntimeTimers &
    ChangeSink & {
      device: { name: string; platform: string };
      /** Whether realtime hints reach this desktop now. */
      realtimeLive?: () => boolean;
    },
) {
  let stopped = false;
  let draining = false;
  const clock = createRuntimeClock(base, options);
  const timers = createRuntimeTimers(clock, options);
  // Drain control work before native teardown; keep execution open for terminal events.
  const control = createRuntimeWork(base.log, clock);
  const execution = createRuntimeWork(base.log, clock);
  let hinted: (() => void) | undefined;
  let reconciledAt = Number.NEGATIVE_INFINITY;
  let deliveredAt = Number.NEGATIVE_INFINITY;
  let due: (() => void) | undefined;
  let reflecting: Fiber.Fiber<void> | undefined;

  const context: RuntimeContext = {
    ...base,
    transportAvailable: () => !draining && !stopped && base.transportAvailable(),
    harness: {
      synchronize: () =>
        !context.transportAvailable()
          ? Promise.reject(new TypeError("Agent transport is suspended."))
          : base.harness.synchronize(),
      closeOrganization: (organizationId) => base.harness.closeOrganization(organizationId),
      execute(command) {
        if (
          command.type !== "close" &&
          command.type !== "interrupt" &&
          !context.transportAvailable()
        )
          return Promise.reject(new TypeError("Agent transport is suspended."));
        return base.harness.execute(command);
      },
    },
    changed(change) {
      if (stopped) return;
      options.notify(change);
      pump();
    },
    progressed(change) {
      if (!stopped) options.notify(change);
    },
    later(callback, milliseconds) {
      if (!active()) return () => {};
      return timers.schedule(
        Effect.sleep(milliseconds).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (active())
                execution.fork(
                  Effect.suspend(() => callback() ?? Effect.void),
                  "Could not run scheduled agent work.",
                );
            }),
          ),
        ),
      );
    },
  };
  const org = context.organizationId;
  let executor: ReturnType<typeof createTurnExecutor>;
  const requests = createRequestBridge(context, {
    report: (live, state) =>
      execution.fork(
        executor.progress(live, { attempt: live.attempt, state }),
        "Could not report agent request state.",
      ),
    isLive: (live) => executor.live.get(live.turnId) === live,
  });
  const epochs = createEpochs(context);
  let cycles = 0;
  executor = createTurnExecutor(context, {
    requests,
    cycles: () => cycles,
    work: execution,
    schedule: (task) => timers.schedule(task),
  });
  const receipts = createInputReceipts(context);
  const steering = createSteering(context, executor, receipts);
  const localTools = createLocalTools(context, { executor });
  const reflection = createReflection(context, { busy: (agentId) => executor.busy(agentId) });
  const memoryCleanup = createMemoryCleanup(context);

  const editMemory = Effect.fn("agentHost.editMemory")(function* (
    operation: Extract<MemoryOperation, { op: "replace" | "remove" }>,
  ) {
    for (const agent of yield* runtimeCall(() => context.agents.all())) {
      if (!agent.home) continue;
      const entries = yield* runtimeCall(() =>
        context.store.memories.list(org, agent.id, undefined, context.now()),
      );
      if (!entries.some((entry) => entry.id === operation.id)) continue;
      yield* runtimeCall(() =>
        context.store.memories.apply(
          org,
          agent.id,
          [operation],
          { turnId: null, conversationId: null, threadId: null },
          context.now(),
        ),
      );
      context.progressed({ userAgentId: agent.id });
      return;
    }
    return yield* new RuntimeWorkError({
      cause: new Error("Memory entry not found on this desktop."),
    });
  });

  const active = () => !draining && !stopped && context.transportAvailable();

  const cycle = Effect.fn("agentHost.cycle")(function* () {
    yield* receipts.flush();
    yield* executor.reportEnds();
    if (!active()) return;
    reconciledAt = context.now();
    cycles++;
    const memoryScopes = yield* memoryCleanup.scopes();
    const result = yield* runtimeCall(() =>
      context.host.reconcile(org, {
        busySessionIds: executor.busySessionIds(),
        turns: steering.facts(),
        ...(memoryScopes && { memoryScopes }),
      }),
    );
    if (!active()) return;
    memoryCleanup.markChecked();
    yield* memoryCleanup.remove(result.removedMemoryScopes);
    wakeAt(result.nextAvailableAt);
    yield* executor.reconcile(result.turns);
    if (!active()) return;
    yield* steering.dispatch(result.inputs);
    if (!active()) return;
    yield* reflect();
  });
  const cycling = createRuntimeCycle(
    control,
    cycle(),
    active,
    "Could not reach Substrate for agent work.",
  );

  /** Memory reviews start from local transcripts, so their checks need no reconciliation. */
  function reflect() {
    return Effect.suspend(() => {
      if (!active()) return Effect.void;
      if (!reflecting || reflecting.pollUnsafe())
        reflecting = control.fork(reflection.dispatch(), "Could not check agent memory reviews.");
      return reflecting ? Fiber.join(reflecting) : Effect.void;
    });
  }

  /** One timer for the time the next queued item becomes available; the cycle covers later ones. */
  function wakeAt(at: string | null) {
    due?.();
    due = undefined;
    if (at === null) return;
    const delay = Math.max(0, Date.parse(at) - context.now());
    if (delay >= idleBackstopMs) return;
    due = context.later(() => {
      due = undefined;
      pump();
    }, delay);
  }

  /**
   * Without live realtime, the regular 30 s cycle. With it, the host reconciles on hints and due
   * times, and here only as a backstop: 2 minutes while a turn is live or an answer is awaited,
   * 5 minutes when idle. A socket `ready` reconciles at once (sync).
   */
  function cycleDue() {
    if (!(options.realtimeLive?.() ?? false)) return true;
    const busy = executor.live.size > 0 || requests.waiting();
    return context.now() - reconciledAt >= (busy ? liveBackstopMs : idleBackstopMs);
  }

  /**
   * Answers arrive with a hint. Without live realtime, or once an open request expires within the
   * backstop, read them every cycle, so that a lost hint never lets a request expire into a deny.
   */
  function answersDue() {
    if (!requests.waiting()) return false;
    const now = context.now();
    if (!(options.realtimeLive?.() ?? false)) return true;
    if (requests.nextExpiry() - now <= liveBackstopMs) return true;
    return now - deliveredAt >= liveBackstopMs;
  }

  const deliver = Effect.suspend(() => {
    if (!active()) return Effect.void;
    deliveredAt = context.now();
    return requests.deliver();
  });
  const deliveryFailure = "Could not deliver agent answers.";

  function pump() {
    cycling.wake();
  }

  const refreshSettings = Effect.suspend(() => (active() ? epochs.refreshSettings() : Effect.void));
  const refreshFailure = "Could not refresh agent sessions after a settings change.";

  function hint() {
    if (!active()) return;
    hinted ??= context.later(() => {
      hinted = undefined;
      pump();
      if (requests.waiting()) control.fork(deliver, deliveryFailure);
    }, hintWindowMs);
  }

  const dispose = Effect.runSync(
    Effect.cached(
      Effect.gen(function* () {
        stopped = true;
        yield* timers.close;
        requests.dispose();
        yield* Effect.all([control.close, execution.close], {
          concurrency: "unbounded",
          discard: true,
        });
      }),
    ),
  );

  const start = Effect.runSync(
    Effect.cached(
      control.run(
        Effect.gen(function* () {
          yield* runtimeCall(() => context.server.register(options.device)).pipe(
            Effect.catch(() => Effect.sync(() => context.log("Could not register this desktop."))),
          );
          if (!active()) return;
          yield* epochs.rotateOutdatedPolicy().pipe(Effect.ignore);
          yield* control.run(refreshSettings, refreshFailure);
          if (!active()) return;
          timers.every(() => {
            if (!active()) return;
            if (answersDue()) control.fork(deliver, deliveryFailure);
            if (!cycleDue()) {
              if (!cycling.busy()) control.fork(reflect(), "Could not check agent memory reviews.");
              return;
            }
            pump();
          }, cycleIntervalMs);
          pump();
          yield* cycling.idle;
        }),
        "Could not start agent work.",
      ),
    ),
  );

  const shutdown = Effect.runSync(
    Effect.cached(
      Effect.gen(function* () {
        draining = true;
        executor.markStopping("retire");
        yield* timers.close;
        yield* control.close;
        executor.markStopping("retire");
        yield* executor.end([...executor.live.keys()], "retire", () =>
          runtimeCall(() => context.harness.closeOrganization(org)).pipe(
            Effect.catch(() =>
              Effect.sync(() => context.log("Could not close the organization's agent sessions.")),
            ),
          ),
        );
        yield* execution.close;
        yield* receipts.flush();
        yield* executor.reportEnds();
      }).pipe(Effect.ensuring(dispose), Effect.orDie),
    ),
  );

  return {
    start: () => runRuntime(active() ? start : Effect.void),
    dispose: () => runRuntime(dispose),
    /**
     * When the organization or account changes: interrupt and close this organization's native
     * sessions and end their turns. The controller may already serve the new organization, so
     * the sessions close through closeOrganization, not through session commands. Their work
     * resumes when the organization is active again.
     */
    shutdown: () => runRuntime(shutdown),
    /**
     * Agents changed, or hints may have been missed: the next turn synchronizes the harness, and
     * sessions of agents whose apps changed rotate.
     */
    agentsChanged() {
      if (!active()) return;
      executor.unsynchronize();
      control.fork(refreshSettings, refreshFailure);
    },
    /** Reconnects and session or app changes run the cycle, and deliver answers, at once. */
    sync(options: { agentsChanged?: boolean } = {}) {
      return runRuntime(
        Effect.gen(function* () {
          if (!active()) return;
          memoryCleanup.invalidate();
          if (options.agentsChanged) executor.unsynchronize();
          yield* control.run(refreshSettings, refreshFailure);
          pump();
          yield* cycling.idle;
          yield* control.run(deliver, deliveryFailure);
        }),
      );
    },
    hint,
    onHarnessEvent(event: HarnessEvent) {
      if (!stopped && event.organizationId === org) executor.onEvent(event);
    },
    /**
     * A held call waits on requestId in its live turn. Until the returned function
     * runs, the request's approval_result item does not steer into that turn: the call itself
     * may still bring the decision. Null for any other call, which does not wait.
     */
    awaitApproval(request: WorkspaceApiRequest, requestId: string) {
      const state = executor.live.get(request.turn.turnId);
      if (!state) return null;
      const current = state.attempt === request.turn.attempt && !state.released && !state.stopping;
      const sameAgent = state.userAgentId === request.agentId && request.organizationId === org;
      if (!current || !sameAgent) return null;
      if (!state.approvals.has(requestId)) state.approvals.set(requestId, "waiting");
      return () => {
        if (state.approvals.get(requestId) === "waiting") state.approvals.delete(requestId);
        context.changed({ userAgentId: state.userAgentId, turnId: state.turnId });
      };
    },
    /**
     * Records what a server tool call published, as seen on its way through main, for the
     * turn's outcome and the transcript. decided: the call waited for approval and returned the
     * owner's decision itself, so the request's approval_result item must not steer into the
     * same turn. The server consumes that item before the agent sees the result, so it never
     * starts a later turn; the turn's end reports it again if this report fails.
     */
    observeToolCall(
      request: WorkspaceApiRequest,
      result: WorkspaceApiResult,
      decided?: { requestId: string },
    ) {
      return runRuntime(
        Effect.gen(function* () {
          const held = executor.live.get(request.turn.turnId);
          if (decided && held?.attempt === request.turn.attempt) {
            held.approvals.set(decided.requestId, "received");
            yield* receipts.record(held, { kind: "approval", id: decided.requestId });
          }
          const found = toolOutputs(request, result);
          if (!found) return;
          const state = executor.live.get(found.turnId);
          if (!state || state.attempt !== request.turn.attempt) return;
          const createdAt = new Date(context.now()).toISOString();
          // A thread answer can deliberately start a top-level message
          // in its origin channel, but a post to another thread or destination is not an answer.
          if (request.tool === "reply") {
            const origin = state.session.origin ?? state.session.destination;
            state.answeredInPlace ||= found.outputs.some(
              (output) =>
                output.kind === "message" &&
                output.conversationId === origin?.conversationId &&
                ((state.session.kind === "dm" &&
                  !origin.threadId &&
                  !request.input.to &&
                  !request.input.topLevel) ||
                  (origin.threadId !== null && output.threadId === origin.threadId) ||
                  (state.session.kind === "thread" &&
                    request.input.topLevel === true &&
                    output.threadId === null)),
            );
          }
          state.outputs.push(...found.outputs);
          yield* executor.append(
            state,
            found.outputs.map((output) => ({
              kind: "output" as const,
              data: outputView(output, createdAt),
            })),
          );
          context.progressed({ turnId: state.turnId });
        }),
      );
    },
    handleLocalTool: localTools,
    memoryList(userAgentId: string) {
      return runRuntime(
        Effect.gen(function* () {
          const agent = yield* runtimeCall(() => context.agents.get(userAgentId));
          if (!agent?.home)
            return yield* new RuntimeWorkError({
              cause: new Error("Open memory on the agent's home desktop."),
            });
          return yield* runtimeCall(() =>
            context.store.memories.list(org, userAgentId, undefined, context.now()),
          );
        }),
      );
    },
    memoryUpdate: (id: string, text: string) => runRuntime(editMemory({ op: "replace", id, text })),
    memoryRemove: (id: string) => runRuntime(editMemory({ op: "remove", id })),

    turnEvents(turnId: string, after?: number) {
      return runRuntime(
        Effect.gen(function* () {
          const events = yield* runtimeCall(() =>
            context.store.events.list(org, turnId, after ?? 0, turnEventsPageSize),
          );
          // Events exist only for attempts that ran here: only an empty page needs the check.
          if (
            !events.length &&
            !(yield* runtimeCall(() => context.store.turnRuns.ranHere(org, turnId)))
          )
            return yield* new RuntimeWorkError({ cause: new Error("Turn not found.") });
          return events;
        }),
      );
    },
    turnRuns(turnId: string) {
      return runRuntime(
        runtimeCall(() => context.store.turnRuns.forTurn(org, turnId)).pipe(
          Effect.map((rows) => rows.map(turnRunView)),
        ),
      );
    },
    homedAgents(): Promise<AgentHomedHere[]> {
      const live = [...executor.live.values()];
      return runRuntime(
        runtimeCall(() => context.agents.all()).pipe(
          Effect.map((agents) =>
            agents
              .filter((agent) => agent.home)
              .map((agent) => ({
                userAgentId: agent.id,
                liveTurnIds: live.flatMap((state) =>
                  state.userAgentId === agent.id ? [state.turnId] : [],
                ),
              })),
          ),
        ),
      );
    },
    liveTurnIds: () => [...executor.live.keys()],
  };
}
export type AgentWorkRuntime = ReturnType<typeof createAgentWorkRuntime>;

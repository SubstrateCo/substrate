import { turnRunView } from "@substrate/client-storage/agent-work";
import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import type { MemoryOperation } from "@substrate/contracts/agent-work";
import { turnEventsPageSize, type AgentHomedHere } from "@substrate/contracts/agent-work/desktop";
import type { HarnessEvent } from "@substrate/contracts/harness-runtime";

import type { ChangeSink, RuntimeTimers } from "../ports.ts";
import { createLocalTools } from "../tools/local-tools.ts";
import { outputView, toolOutputs } from "../turns/tool-results.ts";
import type { RuntimeContext } from "./context.ts";
import { createEpochs } from "./epochs.ts";
import { createInputReceipts } from "./input-receipts.ts";
import { createReflection } from "./memory/reflection.ts";
import { createRequestBridge } from "./requests.ts";
import { createSteering } from "./steering.ts";
import { createTurnExecutor } from "./turn-executor.ts";
import { createRuntimeWork } from "./work.ts";
import { Effect, Exit, Scope } from "effect";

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
  const timers = Scope.makeUnsafe();
  // Drain control work before native teardown; keep execution open for terminal events.
  const control = createRuntimeWork(base.log);
  const execution = createRuntimeWork(base.log);
  let starting: Promise<void> | undefined;
  let shuttingDown: Promise<void> | undefined;
  let disposal: Promise<void> | undefined;
  let cycling: Promise<void> | undefined;
  let again = false;
  let hinted: (() => void) | undefined;
  let reconciledAt = Number.NEGATIVE_INFINITY;
  let deliveredAt = Number.NEGATIVE_INFINITY;
  let due: (() => void) | undefined;
  let reflecting: Promise<void> | undefined;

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
      const timer = Scope.forkUnsafe(timers);
      const clear = () => Effect.runSync(Scope.close(timer, Exit.void));
      const cancel = options.later(() => {
        clear();
        if (active())
          void execution.run(async () => {
            await callback();
          }, "Could not run scheduled agent work.");
      }, milliseconds);
      Effect.runSync(Scope.addFinalizer(timer, Effect.sync(cancel)));
      return clear;
    },
  };
  const org = context.organizationId;
  let executor: ReturnType<typeof createTurnExecutor>;
  const requests = createRequestBridge(context, {
    report: (live, state) =>
      void execution.run(
        () => executor.progress(live, { attempt: live.attempt, state }),
        "Could not report agent request state.",
      ),
    isLive: (live) => executor.live.get(live.turnId) === live,
  });
  const epochs = createEpochs(context);
  let cycles = 0;
  executor = createTurnExecutor(context, { requests, cycles: () => cycles, work: execution });
  const receipts = createInputReceipts(context);
  const steering = createSteering(context, executor, receipts);
  const localTools = createLocalTools(context, { executor });
  const reflection = createReflection(context, { busy: (agentId) => executor.busy(agentId) });

  async function editMemory(operation: Extract<MemoryOperation, { op: "replace" | "remove" }>) {
    for (const agent of await context.agents.all()) {
      if (!agent.home) continue;
      const entries = await context.store.memories.list(org, agent.id, undefined, context.now());
      if (!entries.some((entry) => entry.id === operation.id)) continue;
      await context.store.memories.apply(
        org,
        agent.id,
        [operation],
        { turnId: null, conversationId: null, threadId: null },
        context.now(),
      );
      context.progressed({ userAgentId: agent.id });
      return;
    }
    throw new Error("Memory entry not found on this desktop.");
  }

  const active = () => !draining && !stopped && context.transportAvailable();

  async function cycle() {
    await receipts.flush();
    await executor.reportEnds();
    if (!active()) return;
    reconciledAt = context.now();
    cycles++;
    const result = await context.host.reconcile(org, {
      busySessionIds: executor.busySessionIds(),
      turns: steering.facts(),
    });
    if (!active()) return;
    wakeAt(result.nextAvailableAt);
    await executor.reconcile(result.turns);
    if (!active()) return;
    await steering.dispatch(result.inputs);
    if (!active()) return;
    await reflect();
  }

  /** Memory reviews start from local transcripts, so their checks need no reconciliation. */
  function reflect() {
    if (!active()) return Promise.resolve();
    reflecting ??= control
      .run(() => reflection.dispatch(), "Could not check agent memory reviews.")
      .finally(() => {
        reflecting = undefined;
      });
    return reflecting;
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

  function deliver() {
    if (!active()) return Promise.resolve();
    deliveredAt = context.now();
    return control.run(() => requests.deliver(), "Could not deliver agent answers.");
  }

  function pump() {
    if (!active()) return;
    if (cycling) {
      again = true;
      return;
    }
    cycling = control.run(cycle, "Could not reach Substrate for agent work.").finally(() => {
      cycling = undefined;
      if (again) {
        again = false;
        pump();
      }
    });
  }

  function refreshSettings() {
    if (!active()) return Promise.resolve();
    return control.run(
      () => epochs.refreshSettings(),
      "Could not refresh agent sessions after a settings change.",
    );
  }

  function hint() {
    if (!active()) return;
    hinted ??= context.later(() => {
      hinted = undefined;
      pump();
      if (requests.waiting()) void deliver();
    }, hintWindowMs);
  }

  function dispose() {
    stopped = true;
    Effect.runSync(Scope.close(timers, Exit.void));
    requests.dispose();
    return (disposal ??= Promise.all([control.close(), execution.close()]).then(() => {}));
  }

  async function ranHere(turnId: string) {
    if (!(await context.store.turnRuns.ranHere(org, turnId))) throw new Error("Turn not found.");
  }

  return {
    start() {
      if (!active()) return Promise.resolve();
      return (starting ??= control.run(async () => {
        await context.server
          .register(options.device)
          .catch(() => context.log("Could not register this desktop."));
        if (!active()) return;
        await epochs.rotateOutdatedPolicy().catch(() => {});
        await refreshSettings();
        if (!active()) return;
        const cancel = options.every(() => {
          if (!active()) return;
          if (answersDue()) void deliver();
          if (!cycleDue()) {
            if (!cycling) void reflect();
            return;
          }
          pump();
        }, cycleIntervalMs);
        Effect.runSync(Scope.addFinalizer(timers, Effect.sync(cancel)));
        pump();
        await cycling;
      }, "Could not start agent work."));
    },
    dispose,
    /**
     * When the organization or account changes: interrupt and close this organization's native
     * sessions and end their turns. The controller may already serve the new organization, so
     * the sessions close through closeOrganization, not through session commands. Their work
     * resumes when the organization is active again.
     */
    shutdown() {
      if (shuttingDown) return shuttingDown;
      draining = true;
      executor.markStopping("retire");
      Effect.runSync(Scope.close(timers, Exit.void));
      return (shuttingDown = (async () => {
        try {
          await control.close();
          executor.markStopping("retire");
          await executor.end([...executor.live.keys()], "retire", () =>
            context.harness
              .closeOrganization(org)
              .catch(() => context.log("Could not close the organization's agent sessions.")),
          );
          await execution.close();
          await receipts.flush();
          await executor.reportEnds();
        } finally {
          await dispose();
        }
      })());
    },
    /**
     * Agents changed, or hints may have been missed: the next turn synchronizes the harness, and
     * sessions of agents whose apps changed rotate.
     */
    agentsChanged() {
      if (!active()) return;
      executor.unsynchronize();
      void refreshSettings();
    },
    /** Reconnects and session or app changes run the cycle, and deliver answers, at once. */
    async sync(options: { agentsChanged?: boolean } = {}) {
      if (!active()) return;
      if (options.agentsChanged) executor.unsynchronize();
      await refreshSettings();
      pump();
      await cycling;
      await deliver();
    },
    hint,
    onHarnessEvent(event: HarnessEvent) {
      if (!stopped && event.organizationId === org) executor.onEvent(event);
    },
    /**
     * A held call waits on requestId in its live interactive turn. Until the returned function
     * runs, the request's approval_result item does not steer into that turn: the call itself
     * may still bring the decision. Null for any other call, which does not wait.
     */
    awaitApproval(request: WorkspaceApiRequest, requestId: string) {
      const state = executor.live.get(request.turn.turnId);
      if (state?.attempt !== request.turn.attempt || state.kind !== "interactive") return null;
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
    async observeToolCall(
      request: WorkspaceApiRequest,
      result: WorkspaceApiResult,
      decided?: { requestId: string },
    ) {
      const held = executor.live.get(request.turn.turnId);
      if (decided && held?.attempt === request.turn.attempt) {
        held.approvals.set(decided.requestId, "received");
        await receipts.record(held, { kind: "approval", id: decided.requestId });
      }
      const found = toolOutputs(request, result);
      if (!found) return;
      const state = executor.live.get(found.turnId);
      if (!state || state.attempt !== request.turn.attempt) return;
      const createdAt = new Date(context.now()).toISOString();
      state.outputs.push(...found.outputs);
      await executor.append(
        state,
        found.outputs.map((output) => ({
          kind: "output" as const,
          data: outputView(output, createdAt),
        })),
      );
      context.progressed({ turnId: state.turnId });
    },
    handleLocalTool: localTools,
    async memoryList(userAgentId: string) {
      const agent = await context.agents.get(userAgentId);
      if (!agent?.home) throw new Error("Open memory on the agent's home desktop.");
      return context.store.memories.list(org, userAgentId, undefined, context.now());
    },
    memoryUpdate: (id: string, text: string) => editMemory({ op: "replace", id, text }),
    memoryRemove: (id: string) => editMemory({ op: "remove", id }),

    async turnEvents(turnId: string, after?: number) {
      const events = await context.store.events.list(org, turnId, after ?? 0, turnEventsPageSize);
      // Events exist only for attempts that ran here: only an empty page needs the check.
      if (!events.length) await ranHere(turnId);
      return events;
    },
    async turnRuns(turnId: string) {
      return (await context.store.turnRuns.forTurn(org, turnId)).map(turnRunView);
    },
    async homedAgents(): Promise<AgentHomedHere[]> {
      const live = [...executor.live.values()];
      return (await context.agents.all())
        .filter((agent) => agent.home)
        .map((agent) => ({
          userAgentId: agent.id,
          liveTurnIds: live.flatMap((state) =>
            state.userAgentId === agent.id ? [state.turnId] : [],
          ),
        }));
    },
    liveTurnIds: () => [...executor.live.keys()],
  };
}
export type AgentWorkRuntime = ReturnType<typeof createAgentWorkRuntime>;

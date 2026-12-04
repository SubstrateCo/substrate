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

const cycleIntervalMs = 30_000;
const heartbeatMs = 60_000;
const hintWindowMs = 300;

export function createAgentWorkRuntime(
  base: Omit<RuntimeContext, "changed" | "progressed" | "later">,
  options: RuntimeTimers &
    ChangeSink & {
      device: { name: string; platform: string };
    },
) {
  let stopped = false;
  let draining = false;
  const timers = new Set<() => void>();
  let cycling: Promise<void> | undefined;
  let again = false;
  let hinted: (() => void) | undefined;

  const context: RuntimeContext = {
    ...base,
    changed(change) {
      if (stopped) return;
      options.notify(change);
      pump();
    },
    progressed(change) {
      if (!stopped) options.notify(change);
    },
    later(callback, milliseconds) {
      const clear = options.later(() => {
        timers.delete(clear);
        if (!stopped) callback();
      }, milliseconds);
      timers.add(clear);
      return () => {
        timers.delete(clear);
        clear();
      };
    },
  };
  const org = context.organizationId;
  let executor: ReturnType<typeof createTurnExecutor>;
  const requests = createRequestBridge(context, {
    report: (live, state) => void executor.progress(live, { attempt: live.attempt, state }),
    isLive: (live) => executor.live.get(live.turnId) === live,
  });
  const epochs = createEpochs(context);
  executor = createTurnExecutor(context, { requests, epochs });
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

  const active = () => !draining && !stopped;

  async function cycle() {
    await receipts.flush();
    await executor.reportEnds();
    if (!active()) return;
    const result = await context.host.reconcile(org, {
      busySessionIds: executor.busySessionIds(),
      turns: steering.facts(),
    });
    if (!active()) return;
    await executor.reconcile(result.turns);
    await steering.dispatch(result.inputs);
    await reflection.dispatch();
  }

  function pump() {
    if (stopped || draining) return;
    if (cycling) {
      again = true;
      return;
    }
    cycling = cycle()
      .catch(() => context.log("Could not reach Substrate for agent work."))
      .finally(() => {
        cycling = undefined;
        if (again) {
          again = false;
          pump();
        }
      });
  }

  async function refreshSettings() {
    await epochs
      .refreshSettings()
      .catch(() => context.log("Could not refresh agent sessions after a settings change."));
  }

  function hint() {
    hinted ??= context.later(() => {
      hinted = undefined;
      pump();
      if (requests.waiting())
        void requests.deliver().catch(() => context.log("Could not deliver agent answers."));
    }, hintWindowMs);
  }

  function dispose() {
    stopped = true;
    for (const clear of timers) clear();
    timers.clear();
    requests.dispose();
  }

  async function ranHere(turnId: string) {
    const runs = await context.store.turnRuns.forTurn(org, turnId);
    if (!runs.length) throw new Error("Turn not found.");
    return runs;
  }

  return {
    async start() {
      await context.server
        .register(options.device)
        .catch(() => context.log("Could not register this desktop."));
      await epochs.rotateOutdatedPolicy().catch(() => {});
      await refreshSettings();
      timers.add(
        options.every(() => {
          void context.server.heartbeat().catch(() => context.log("Could not reach the server."));
        }, heartbeatMs),
      );
      timers.add(
        options.every(() => {
          pump();
          if (requests.waiting())
            void requests.deliver().catch(() => context.log("Could not deliver agent answers."));
        }, cycleIntervalMs),
      );
      pump();
      await cycling;
    },
    dispose,
    /**
     * When the organization or account changes: interrupt and close this organization's native
     * sessions and end their turns. The controller may already serve the new organization, so
     * the sessions close through closeOrganization, not through session commands. Their work
     * resumes when the organization is active again.
     */
    async shutdown() {
      draining = true;
      for (const clear of timers) clear();
      timers.clear();
      await cycling;
      await executor.end([...executor.live.keys()], "retire", () =>
        context.harness
          .closeOrganization(org)
          .catch(() => context.log("Could not close the organization's agent sessions.")),
      );
      dispose();
    },
    /**
     * Agents changed, or hints may have been missed: the next turn synchronizes the harness, and
     * sessions of agents whose apps changed rotate.
     */
    agentsChanged() {
      executor.unsynchronize();
      void refreshSettings();
    },
    /** Reconnects and session or app changes run the cycle, and deliver answers, at once. */
    async sync() {
      await refreshSettings();
      pump();
      await cycling;
      await requests.deliver().catch(() => context.log("Could not deliver agent answers."));
    },
    hint,
    onHarnessEvent(event: HarnessEvent) {
      if (event.organizationId === org) executor.onEvent(event);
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
      context.progressed({ userAgentId: state.userAgentId, turnId: state.turnId });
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
      await ranHere(turnId);
      return context.store.events.list(org, turnId, after ?? 0, turnEventsPageSize);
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

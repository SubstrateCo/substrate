import { AgentWorkStore } from "@substrate/client-storage/agent-work";
import { agentToolProvider, harnessConfiguration } from "@substrate/contracts/agent-tools";
import {
  liveTurnStatuses,
  sessionKeys,
  folderKeys,
  triggerRegistry,
  type AgentRequestDelivery,
  type AgentSessionKind,
  type AgentSourceMessage,
  type CloseRequestStatus,
  type InboxSourceRef,
  type TurnInterruption,
} from "@substrate/contracts/agent-work";
import type {
  HostFinishResult,
  HostItem,
  HostSession,
  HostTurn,
  HostReconcileInput,
  HostReconcileResult,
  HostSteerResult,
} from "@substrate/contracts/agent-work/control";
import type { AgentWorkChange } from "@substrate/contracts/agent-work/desktop";
import type { AppSettings } from "@substrate/contracts/apps";
import {
  isHarnessErrorCode,
  type AdapterCapabilities,
  type HarnessCommand,
  type HarnessCommandResult,
  type HarnessErrorCode,
  type HarnessEvent,
  type HarnessEventBody,
  type TurnKind,
  type TurnResult,
} from "@substrate/contracts/harness-runtime";
import {
  createHarnessHost,
  type AdapterContext,
  type ConnectNative,
  type NativeAdapter,
  type RuntimeHarnessHost,
} from "@substrate/harness-runtime";
import { createOpenSessions } from "@substrate/harness-runtime/open-sessions";

import type { AgentWorkServer, CatalogAgent, HostApi, HostFinish } from "../ports.ts";
import { agentWorkFailure } from "./failures.ts";
import type { AgentMetric } from "./metrics.ts";
import { createAgentWorkRuntime } from "./runtime.ts";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const agentId = "00000000-0000-4000-8000-0000000000a1";
export const organizationId = "org-1";
export const permissionRequest = {
  type: "approval" as const,
  title: "ls",
  detail: "ls",
  options: [
    { id: "allow", label: "Allow", style: "approve" as const },
    { id: "deny", label: "Reject", style: "deny" as const },
  ],
};

const noCapabilities: AdapterCapabilities = {
  steer: false,
  steerEvidence: false,
  compact: false,
  usage: false,
  noAskProfile: false,
  interruptReceipt: false,
};

export class CodeError extends Error {
  readonly code: HarnessErrorCode;
  constructor(code: HarnessErrorCode) {
    super(code);
    this.code = code;
  }
}

export type HostResult = Awaited<ReturnType<RuntimeHarnessHost["execute"]>>;

type HostCall = { method: keyof HostApi; turnId?: string; itemId?: string; body: unknown };

export function deferred<T = unknown>() {
  return Promise.withResolvers<T>();
}

interface FixtureHooks {
  connect?: () => Promise<void>;
  synchronize?: () => Promise<void>;
  /**
   * Replaces the controller's result of a command. Return undefined to keep the default. next
   * sends the command to the host, so a hook can let the command reach the host and then fail.
   */
  command?: (
    command: HarnessCommand,
    next: () => Promise<HostResult>,
  ) => Promise<HostResult> | undefined;
  openRequest?: () => ReturnType<AgentWorkServer["openRequest"]>;
  sources?: () => Promise<void>;
}

interface FakeNative {
  context: AdapterContext;
  finish?: (result: TurnResult) => void;
}

interface ServerTurn extends HostTurn {
  leased: boolean;
  finished?: HostFinish;
}

const live = (turn: ServerTurn) => liveTurnStatuses.includes(turn.turn.status);

function placeOf(kind: AgentSessionKind, id: string) {
  if (kind === "dm") return { conversationId: id, threadId: null };
  if (kind === "thread") return { conversationId: crypto.randomUUID(), threadId: id };
  return null;
}

function attentionReason(
  turn: ServerTurn,
  evidence: { unfinishedTool: boolean; unfinishedToolReplayable?: boolean },
) {
  const unconfirmed = turn.items.some(
    (entry) => (entry.steered && entry.status === "submitted") || entry.status === "uncertain",
  );
  if (turn.turn.recoveries >= 3 || !turn.turn.autoContinue) return "interrupted_again";
  if (evidence.unfinishedTool && !evidence.unfinishedToolReplayable) return "unfinished_tool";
  if (unconfirmed) return "uncertain_input";
  return null;
}
const iso = (time: number) => new Date(time).toISOString();

function fakeControlPlane(clock: () => number) {
  const sessions = new Map<string, HostSession>();
  const turns = new Map<string, ServerTurn>();
  const claimQueue: string[] = [];
  const waiting: HostItem[] = [];
  const calls: HostCall[] = [];
  const outage = { host: false };
  /** When the server says the next queued item becomes available. */
  const queue: Pick<HostReconcileResult, "nextAvailableAt"> = { nextAvailableAt: null };

  function session(kind: AgentSessionKind, id: string, userAgentId = agentId): HostSession {
    const key = sessionKeys[kind](id);
    const existing = [...sessions.values()].find(
      (entry) => entry.key === key && entry.userAgentId === userAgentId,
    );
    if (existing) return existing;
    const created: HostSession = {
      id: crypto.randomUUID(),
      userAgentId,
      key,
      kind,
      status: "idle",
      origin: placeOf(kind, id),
      destination: null,
      resetGeneration: 0,
      resetReason: null,
    };
    sessions.set(created.id, created);
    return created;
  }

  function item(
    sessionId: string,
    sourceRef: InboxSourceRef,
    body: string | null = null,
  ): HostItem {
    return {
      id: crypto.randomUUID(),
      sessionId,
      source: sourceRef.source,
      sourceRef,
      body,
      lane: triggerRegistry[sourceRef.source].lane,
      status: "pending",
      steered: false,
      request: null,
      createdAt: iso(clock()),
    };
  }

  function queueTurn(input: {
    session: HostSession;
    items: HostItem[];
    kind?: TurnKind;
    handoff?: boolean;
  }) {
    const kind =
      input.kind ??
      (input.items.some((entry) => triggerRegistry[entry.source].turnMode === "interactive")
        ? "interactive"
        : "unattended");
    const id = crypto.randomUUID();
    const folderKey =
      input.session.kind === "memory"
        ? folderKeys.memory(input.session.userAgentId)
        : folderKeys.main(input.session.userAgentId);
    const turn: ServerTurn = {
      turn: {
        id,
        userAgentId: input.session.userAgentId,
        sessionId: input.session.id,
        folderKey,
        kind,
        status: "assigned",
        attempt: 1,
        generation: 1,
        handoff: input.handoff ?? false,
        interruption: null,
        recoveries: 0,
        autoContinue: true,
        resumesTurnId: null,
        leaseExpiresAt: null,
        createdAt: iso(clock()),
        startedAt: null,
      },
      session: input.session,
      items: input.items.map((entry) => ({ ...entry, status: "submitted" })),
      leased: false,
    };
    turns.set(id, turn);
    claimQueue.push(id);
    return turn;
  }

  function view(turn: ServerTurn): HostTurn {
    return structuredClone({
      turn: turn.turn,
      session: sessions.get(turn.session.id) ?? turn.session,
      items: turn.items.filter(
        (entry) => entry.status === "submitted" || entry.status === "uncertain",
      ),
    });
  }

  function reachable() {
    if (outage.host) throw new TypeError("fetch failed");
  }

  function held(turnId: string, attempt: number) {
    const turn = turns.get(turnId);
    const holds = turn?.leased === true && live(turn) && turn.turn.attempt === attempt;
    if (!turn || !holds)
      throw agentWorkFailure("CONFLICT", "This device no longer runs this turn.");
    return turn;
  }

  const neverStarted = (turn: ServerTurn) =>
    turn.turn.status === "assigned" && turn.turn.startedAt === null && turn.turn.attempt === 1;

  function requeue(turn: ServerTurn) {
    turn.turn.status = "cancelled";
    turn.leased = false;
    for (const entry of turn.items) if (!entry.steered) entry.status = "pending";
  }

  function receiveInline(turn: ServerTurn, requestIds: string[] = []) {
    const decided = waiting.filter(
      (entry) =>
        entry.sessionId === turn.turn.sessionId &&
        entry.sourceRef.source === "approval_result" &&
        requestIds.includes(entry.sourceRef.requestId),
    );
    for (const entry of decided) {
      entry.status = "consumed";
      waiting.splice(waiting.indexOf(entry), 1);
    }
  }

  function retry(turnId: string) {
    const turn = turns.get(turnId)!;
    turn.turn.status = "assigned";
    turn.turn.attempt += 1;
    turn.turn.generation += 1;
    turn.leased = true;
  }

  function end(turn: ServerTurn, input: HostFinish) {
    if (turn.session.kind === "memory" && input.attentionReason === "memory_capacity")
      input = { ...input, status: "needs_attention" };
    receiveInline(turn, input.decidedRequestIds);
    const consumed = new Set(input.consumedItemIds ?? []);
    const queued = new Set(input.stillQueuedItemIds ?? []);
    const keep = input.status === "needs_attention";
    const settled: Omit<HostFinishResult, "status"> = {
      consumed: [],
      requeued: [],
      uncertain: [],
    };
    for (const entry of turn.items) {
      if (entry.status !== "submitted") continue;
      if (!entry.steered) {
        if (!keep) settled.consumed.push(entry.id);
      } else if (consumed.has(entry.id)) settled.consumed.push(entry.id);
      else if (queued.has(entry.id)) settled.requeued.push(entry.id);
      else settled.uncertain.push(entry.id);
    }
    for (const entry of turn.items) {
      if (settled.consumed.includes(entry.id)) entry.status = "consumed";
      if (settled.uncertain.includes(entry.id)) entry.status = "uncertain";
      if (settled.requeued.includes(entry.id)) {
        entry.status = "pending";
        entry.steered = false;
        waiting.push(entry);
      }
    }
    turn.turn.status = settled.uncertain.length && !keep ? "needs_attention" : input.status;
    turn.turn.interruption = input.interruption ?? turn.turn.interruption;
    turn.leased = false;
    turn.finished = input;
    return { status: turn.turn.status, ...settled };
  }

  const operations: Omit<HostApi, "reconcile"> & {
    sync(this: void): Promise<HostTurn[]>;
    steer(
      this: void,
      organizationId: string,
      turnId: string,
      input: HostReconcileInput["turns"][number],
    ): Promise<HostSteerResult>;
  } = {
    async quota(_organization, input) {
      reachable();
      calls.push({ method: "quota", body: input });
    },
    async submitReflect(_organization, input) {
      reachable();
      calls.push({ method: "submitReflect", body: input });
      const paused = [...turns.values()].find(
        (turn) =>
          turn.session.kind === "memory" &&
          turn.turn.userAgentId === input.userAgentId &&
          turn.turn.status === "needs_attention",
      );
      if (paused) {
        if (
          input.capacityRestored?.turnId !== paused.turn.id ||
          input.capacityRestored.attempt !== paused.turn.attempt ||
          paused.finished?.attentionReason !== "memory_capacity"
        )
          return false;
        retry(paused.turn.id);
        return true;
      }
      if (input.capacityRestored) return false;
      if (
        [...turns.values()].some(
          (turn) =>
            turn.session.kind === "memory" &&
            turn.turn.userAgentId === input.userAgentId &&
            live(turn),
        )
      )
        return false;
      const owner = session("memory", input.userAgentId, input.userAgentId);
      queueTurn({
        session: owner,
        items: [item(owner.id, { source: "reflect", through: input.through })],
        kind: "unattended",
      });
      return true;
    },
    async sync() {
      reachable();
      return [...turns.values()].flatMap((turn) => (turn.leased && live(turn) ? [view(turn)] : []));
    },
    async start(_organization, turnId, input) {
      reachable();
      calls.push({ method: "start", turnId, body: input });
      const turn = held(turnId, input.attempt);
      for (const entry of turn.items)
        if (input.droppedItemIds.includes(entry.id)) entry.status = "dropped";
      if (turn.turn.status === "assigned" && turn.turn.attempt === 1) {
        if (!turn.items.some((entry) => entry.status === "submitted")) {
          turn.turn.status = "cancelled";
          turn.leased = false;
          return turn.turn.status;
        }
      }
      if (turn.turn.status === "assigned") {
        turn.turn.status = "running";
        turn.turn.startedAt ??= iso(clock());
      }
      return turn.turn.status;
    },
    async progress(_organization, turnId, input) {
      reachable();
      calls.push({ method: "progress", turnId, body: input });
      const turn = turns.get(turnId)!;
      for (const entry of turn.items)
        if (input.consumedItemIds?.includes(entry.id) && entry.status === "submitted")
          entry.status = "consumed";
      if (!turn.leased || !live(turn) || turn.turn.attempt !== input.attempt)
        return turn.turn.status;
      if (input.state === "waiting" && turn.turn.status === "running") turn.turn.status = "waiting";
      if (input.state === "running" && turn.turn.status === "waiting") turn.turn.status = "running";
      if (input.wrappedUp) turn.turn.autoContinue = false;
      return turn.turn.status;
    },
    async finish(_organization, turnId, input) {
      reachable();
      calls.push({ method: "finish", turnId, body: input });
      return end(held(turnId, input.attempt), input);
    },
    async retryLater(_organization, turnId, input) {
      reachable();
      calls.push({ method: "retryLater", turnId, body: input });
      const turn = held(turnId, input.attempt);
      if (!neverStarted(turn)) return "kept";
      requeue(turn);
      return "requeued";
    },
    async recover(_organization, turnId, input) {
      reachable();
      calls.push({ method: "recover", turnId, body: input });
      const turn = held(turnId, input.attempt);
      if (neverStarted(turn)) {
        requeue(turn);
        return { action: "requeued" };
      }
      if (turn.turn.status === "stopping" || turn.turn.handoff) {
        const action =
          turn.turn.status === "stopping" && turn.turn.interruption === "stop"
            ? "cancelled"
            : "interrupted";
        end(turn, { attempt: input.attempt, status: action });
        return { action };
      }
      const reason = attentionReason(turn, input);
      if (reason) {
        turn.turn.status = "needs_attention";
        turn.leased = false;
        return { action: "needs_attention", reason };
      }
      turn.turn.status = "assigned";
      turn.turn.attempt += 1;
      turn.turn.generation += 1;
      turn.turn.recoveries += 1;
      turn.turn.interruption = "app";
      return { action: "continue" };
    },
    async steer(_organization, turnId, input) {
      reachable();
      const turn = held(turnId, input.attempt);
      const folder = waiting.filter((entry) => {
        return entry.status === "pending" && entry.sessionId === turn.session.id;
      });
      const steered: HostItem[] = [];
      const rotating = [...turns.values()].some(
        (other) => other.session.id === turn.session.id && other.turn.handoff && live(other),
      );
      for (const entry of folder) {
        const ref = entry.sourceRef;
        const joins =
          triggerRegistry[entry.source].steerable &&
          entry.sessionId === turn.turn.sessionId &&
          turn.turn.kind === "interactive" &&
          input.harnessCanSteer &&
          !turn.turn.handoff &&
          !rotating &&
          turn.turn.status !== "stopping" &&
          !(ref.source === "approval_result" && input.awaitingRequestIds.includes(ref.requestId));
        if (!joins) continue;
        entry.status = "submitted";
        entry.steered = true;
        waiting.splice(waiting.indexOf(entry), 1);
        turn.items.push(entry);
        steered.push(structuredClone(entry));
      }
      return {
        items: steered,
        waiting: folder.some(
          (entry) => entry.lane === "owner" && !steered.some((other) => other.id === entry.id),
        ),
      };
    },
    async receipt(_organization, input) {
      reachable();
      calls.push({ method: "receipt", turnId: input.turnId, body: input });
      const turn = turns.get(input.turnId)!;
      const { receipt } = input;
      if (receipt.kind === "approval") {
        receiveInline(turn, [receipt.id]);
        return;
      }
      if (turn.turn.attempt !== input.attempt) return;
      const entry = turn.items.find((candidate) => candidate.id === receipt.id);
      if (!entry) throw agentWorkFailure("FORBIDDEN", "Input no longer belongs to this turn.");
      if (receipt.result === "undelivered") {
        turn.items.splice(turn.items.indexOf(entry), 1);
        entry.status = "pending";
        entry.steered = false;
        waiting.push(entry);
      } else if (receipt.result === "uncertain") entry.status = "uncertain";
      else if (receipt.result === "inaccessible") entry.status = "dropped";
    },
    async submitEpoch(_organization, input) {
      reachable();
      calls.push({ method: "submitEpoch", body: input });
      if (
        [...turns.values()].some((turn) =>
          turn.items.some(
            (entry) =>
              entry.sessionId === input.sessionId &&
              entry.sourceRef.source === "epoch" &&
              entry.sourceRef.fromEpoch === input.fromEpoch,
          ),
        )
      )
        return false;
      const owner = sessions.get(input.sessionId)!;
      queueTurn({
        session: owner,
        items: [item(owner.id, { source: "epoch", fromEpoch: input.fromEpoch }, input.body)],
        kind: "unattended",
        handoff: true,
      });
      return true;
    },
  };
  const { sync, steer, ...commands } = operations;
  const api: HostApi = {
    ...commands,
    async reconcile(organization, input) {
      reachable();
      calls.push({ method: "reconcile", body: input });
      const busy = new Set([
        ...input.busySessionIds,
        ...[...turns.values()].flatMap((turn) =>
          turn.leased && live(turn) ? [turn.session.id] : [],
        ),
      ]);
      const queued = claimQueue
        .splice(0)
        .sort((a, b) => Number(turns.get(b)!.turn.handoff) - Number(turns.get(a)!.turn.handoff));
      for (const id of queued) {
        const turn = turns.get(id)!;
        if (turn.turn.status !== "assigned") continue;
        const demand =
          !turn.turn.handoff ||
          queued.some((otherId) => {
            const other = turns.get(otherId)!;
            return (
              other.session.id === turn.session.id &&
              !other.turn.handoff &&
              other.turn.status === "assigned"
            );
          }) ||
          waiting.some(
            (entry) =>
              entry.sessionId === turn.session.id &&
              entry.status === "pending" &&
              triggerRegistry[entry.source].canStartTurn &&
              entry.source !== "epoch",
          );
        if (busy.has(turn.session.id) || !demand) claimQueue.push(id);
        else {
          turn.leased = true;
          busy.add(turn.session.id);
        }
      }
      const inputs = [];
      for (const facts of input.turns) {
        const turn = turns.get(facts.turnId);
        if (!turn?.leased || !live(turn)) continue;
        if (turn.turn.attempt !== facts.attempt || turn.turn.status === "stopping") continue;
        const result = await steer(organization, facts.turnId, facts);
        if (result.items.length || result.waiting)
          inputs.push({ turnId: facts.turnId, attempt: facts.attempt, ...result });
      }
      return { turns: await sync(), inputs, nextAvailableAt: queue.nextAvailableAt };
    },
  };

  return {
    api,
    queue,
    sessions,
    turns,
    waiting,
    calls,
    outage,
    session,
    item,
    queueTurn,
    /** The owner stops the turn, or sends a waiting item now. */
    stop(turnId: string, interruption: TurnInterruption = "stop") {
      const turn = turns.get(turnId)!;
      turn.turn.status = "stopping";
      turn.turn.interruption = interruption;
    },
    /** The server ended the lease, as when the agent moved to another device. */
    release(turnId: string) {
      const turn = turns.get(turnId)!;
      turn.leased = false;
      turn.turn.status = "interrupted";
      turn.turn.interruption = "moved";
    },
    reset(sessionId: string, reason: "new_topic" | "start_fresh" = "start_fresh") {
      const owner = sessions.get(sessionId)!;
      owner.resetGeneration += 1;
      owner.resetReason = reason;
    },
    /** The owner retries a turn that needs attention: it runs again as its next attempt. */
    retry,
  };
}

/**
 * A runtime on a real SQLite store and the real harness host, with a fake server control plane,
 * a fake native adapter and a manual clock. A thin controller in between checks the
 * organization and reports host failures by code, as the worker and controller do. Reuse a
 * store path to simulate an app restart.
 */
export async function runtimeFixture(
  options: {
    path?: string;
    capabilities?: Partial<AdapterCapabilities>;
    model?: string;
    now?: number;
    agents?: CatalogAgent[];
    transportAvailable?: () => boolean;
    recordAgentMetric?: (sample: AgentMetric) => void;
  } = {},
) {
  const path = options.path ?? ":memory:";
  const statements: string[] = [];
  const store = await AgentWorkStore.open(path, undefined, (query) => statements.push(query));
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  const accountDirectory = await mkdtemp(join(tmpdir(), "opencode", "agent-work-host-"));
  let now = options.now ?? Date.parse("2026-06-01T10:00:00Z");
  const apps: AppSettings = { organizationId, enabledApps: ["messages", "agents"] };
  const messages = new Map<string, AgentSourceMessage>();
  const control = fakeControlPlane(() => now);
  const requestPosts: { method: string; body: unknown }[] = [];
  let requestSequence = 0;
  let answers: AgentRequestDelivery[] = [];
  const commands: HarnessCommand[] = [];
  const changes: AgentWorkChange[] = [];
  const stillQueued: string[] = [];
  const capabilities = { ...noCapabilities, ...options.capabilities };
  const timers: {
    at: number;
    callback: () => void;
    cleared: boolean;
    source: "native" | "runtime";
  }[] = [];
  const intervals = new Set<{ milliseconds: number; callback: () => void }>();
  const catalog: CatalogAgent[] = options.agents ?? [
    {
      id: agentId,
      organizationId,
      name: "Scout",
      harness: "claude",
      enabled: true,
      disabledApps: [],
      home: true,
      instructions: "",
    },
  ];
  const outage = { sources: false, openRequest: false };
  const hooks: FixtureHooks = {};
  const closedRequests: CloseRequestStatus[] = [];
  const harness = { activeOrganizationId: organizationId };
  /** Whether realtime hints reach the desktop. */
  const realtime = { live: false };
  const closedOrganizations: string[] = [];
  const logs: string[] = [];
  const synchronizations = { count: 0 };

  const server: AgentWorkServer = {
    register: async (body) => void requestPosts.push({ method: "register", body }),
    heartbeat: async () => void requestPosts.push({ method: "heartbeat", body: null }),
    catalog: async () => catalog.map((agent) => ({ ...agent })),
    async sources(_organization, ids) {
      if (hooks.sources) await hooks.sources();
      if (outage.sources) throw new TypeError("fetch failed");
      return {
        messages: ids.flatMap((id) => (messages.has(id) ? [messages.get(id)!] : [])),
        inaccessible: ids.filter((id) => !messages.has(id)),
      };
    },
    async threadMessages(_organization, _conversation, threadId, beforeMessageId) {
      const page = [...messages.values()];
      const end = beforeMessageId
        ? page.findIndex((message) => message.id === beforeMessageId)
        : page.length;
      return page
        .slice(0, end)
        .flatMap((message) =>
          message.threadId === threadId
            ? [
                {
                  id: message.id,
                  body: message.body,
                  createdAt: message.createdAt,
                  authorType:
                    message.author.kind === "agent" ? ("agent" as const) : ("human" as const),
                  originTurnId: null,
                },
              ]
            : [],
        )
        .slice(-50);
    },
    async openRequest(body) {
      requestPosts.push({ method: "openRequest", body });
      if (outage.openRequest) throw new TypeError("fetch failed");
      if (hooks.openRequest) return hooks.openRequest();
      return { id: `server-${++requestSequence}`, status: "pending" };
    },
    async closeRequest(_organization, requestId, status) {
      requestPosts.push({ method: "closeRequest", body: { requestId, status } });
      closedRequests.push(status);
      answers = answers.filter((answer) => answer.requestId !== requestId);
    },
    async requestAnswers() {
      requestPosts.push({ method: "requestAnswers", body: null });
      return answers.slice();
    },
    requestStatus: async () => ({ status: "pending", outcome: null }),
  };

  function later(
    callback: () => void,
    milliseconds: number,
    source: (typeof timers)[number]["source"] = "native",
  ) {
    const timer = { at: now + milliseconds, callback, cleared: false, source };
    timers.push(timer);
    return () => {
      timer.cleared = true;
    };
  }

  const natives = new Map<string, FakeNative>();
  const open = new Map<string, FakeNative>();
  let nativeCount = 0;
  const connect: ConnectNative = async (_harness, context, _prefix, resumeId) => {
    await hooks.connect?.();
    const native: FakeNative = { context };
    const adapter: NativeAdapter = {
      capabilities: { ...capabilities },
      nativeSessionId: resumeId ?? `native-${++nativeCount}`,
      turn: () =>
        new Promise((resolve) => {
          native.finish = resolve;
        }),
      steer: async () => {},
      compact: async () => {},
      interrupt: async () => ({ stillQueuedInputIds: [...stillQueued] }),
      respond: async () => {},
      disconnect: async () =>
        native.finish?.({ status: "failed", error: "The native session closed." }),
    };
    natives.set(adapter.nativeSessionId, native);
    return adapter;
  };

  const workerSessions = createOpenSessions();
  let host: RuntimeHarnessHost;
  let unsubscribe = () => {};

  function deliver(event: HarnessEvent) {
    workerSessions.observe(event);
    if (event.type === "session.closed") open.delete(event.sessionId);
    runtime.onHarnessEvent(event);
  }

  const tools = agentToolProvider({ local: (request) => runtime.handleLocalTool(request) });
  async function startHost() {
    host = await createHarnessHost({
      accountDirectory,
      connect,
      clock: { now: () => now, later },
      tools,
    });
    unsubscribe = host.subscribe(deliver);
    await host.configure(
      harnessConfiguration({
        organizationId,
        enabledApps: apps.enabledApps,
        agents: catalog.map((agent) => ({
          id: agent.id,
          name: agent.name,
          instructions: agent.instructions,
          harness: agent.harness,
          model: options.model,
          enabled: agent.enabled,
          disabledApps: agent.disabledApps,
          substrateGuide: false,
        })),
      }),
    );
  }

  async function workerExited() {
    unsubscribe();
    const closed = workerSessions.exited();
    open.clear();
    await host.dispose();
    await startHost();
    for (const event of closed) deliver({ ...event, timestamp: now });
  }

  const inflight = new Set<Promise<HostResult>>();
  function hostCommand(command: HarnessCommand): Promise<HostResult> {
    const pending = sendToHost(command);
    const tracked = pending.catch(() => {});
    inflight.add(tracked);
    void tracked.finally(() => inflight.delete(tracked));
    return pending;
  }

  async function sendToHost(command: HarnessCommand): Promise<HostResult> {
    try {
      if (command.type !== "open") return await host.execute(command);
      workerSessions.opening(command);
      try {
        const ref = await host.execute(command);
        workerSessions.opened(command.sessionId);
        open.set(command.sessionId, natives.get(ref.nativeSessionId)!);
        return ref;
      } catch (error) {
        workerSessions.openFailed(command.sessionId);
        throw error;
      }
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      throw new CodeError(isHarnessErrorCode(code) ? code : "harness-error");
    }
  }

  function createRuntime() {
    return createAgentWorkRuntime(
      {
        organizationId,
        store,
        server,
        transportAvailable: options.transportAvailable ?? (() => true),
        recordAgentMetric: options.recordAgentMetric,
        host: control.api,
        harness: {
          synchronize: async () => {
            synchronizations.count++;
            if (hooks.synchronize) await hooks.synchronize();
          },
          async execute<C extends HarnessCommand>(command: C) {
            commands.push(command);
            if (command.organizationId !== harness.activeOrganizationId)
              throw new CodeError("organization-unavailable");
            const hooked = hooks.command?.(command, () => hostCommand(command));
            // SAFETY: the host returns the result shape of each command, as the controller does.
            return (await (hooked ?? hostCommand(command))) as HarnessCommandResult<C>;
          },
          async closeOrganization(organization) {
            closedOrganizations.push(organization);
            await host.closeOrganization(organization);
          },
        },
        agents: {
          all: () => server.catalog(),
          async get(id) {
            return (await server.catalog()).find((agent) => agent.id === id);
          },
          invalidate: () => {},
        },
        enabledApps: async () => apps.enabledApps,
        now: () => now,
        log: (message) => logs.push(message),
      },
      {
        device: { name: "Laptop", platform: "win32" },
        notify: (change) => {
          changes.push(change);
        },
        every(callback, milliseconds) {
          const interval = { milliseconds, callback };
          intervals.add(interval);
          return () => {
            intervals.delete(interval);
          };
        },
        later: (callback, milliseconds) => later(callback, milliseconds, "runtime"),
        realtimeLive: () => realtime.live,
      },
    );
  }
  let runtime = createRuntime();
  await startHost();

  async function settle() {
    for (let round = 0; round < 20; round++) {
      for (let index = 0; index < 40; index++)
        await new Promise((resolve) => setImmediate(resolve));
      if (!inflight.size) return;
      await Promise.all(inflight);
    }
  }

  async function advance(milliseconds: number) {
    now += milliseconds;
    for (const timer of timers.filter((entry) => entry.at <= now && !entry.cleared)) {
      timer.cleared = true;
      timer.callback();
    }
    await settle();
  }

  interface OwnerMessageInput {
    userAgentId?: string;
    conversationId?: string;
    threadId?: string;
    dmReplyTo?: { conversationId: string; messageId: string };
    body?: string;
    visible?: boolean;
  }

  function ownerItem(input: OwnerMessageInput = {}) {
    const messageId = crypto.randomUUID();
    const conversationId =
      input.dmReplyTo?.conversationId ?? input.conversationId ?? crypto.randomUUID();
    const threadId = input.dmReplyTo?.messageId ?? input.threadId ?? null;
    const owner = input.threadId
      ? control.session("thread", input.threadId, input.userAgentId)
      : control.session("dm", threadId ?? messageId, input.userAgentId);
    owner.origin = { conversationId, threadId: threadId ?? messageId };
    if (input.visible !== false)
      messages.set(messageId, {
        id: messageId,
        conversationId,
        threadId,
        conversationName: "Owner",
        conversationKind: input.threadId ? "channel" : "dm",
        author: { actorId: "owner-actor", name: "Owner", kind: "owner" },
        body: input.body ?? "Hello",
        createdAt: iso(now),
      });
    const entry = control.item(owner.id, {
      source: "owner_message",
      messageId,
      conversationId,
      threadId,
    });
    return { item: entry, session: owner, messageId, conversationId };
  }

  function turnCommand(turnId: string) {
    const matching = commands.filter(
      (command): command is Extract<HarnessCommand, { type: "turn" }> =>
        command.type === "turn" && command.turnId === turnId,
    );
    return matching.at(-1)!;
  }

  async function reply(turnId: string, to?: { conversationId: string; threadId: string | null }) {
    const { session } = control.turns.get(turnId)!;
    const place = to ?? session.destination ?? session.origin!;
    const { attempt } = tools.bind(turnCommand(turnId).context, turnId);
    await runtime.observeToolCall(
      {
        tool: "reply",
        organizationId,
        agentId: session.userAgentId,
        turn: { turnId, attempt },
        input: { requestId: crypto.randomUUID(), body: "Done", ...(to && { to }) },
      },
      {
        success: true,
        data: {
          messageId: crypto.randomUUID(),
          conversationId: place.conversationId,
          threadId: place.threadId,
          questionId: null,
          createdAt: iso(now),
        },
      },
    );
  }

  return {
    store,
    reply,
    async completeWithReply(turnId: string) {
      await reply(turnId);
      await this.emit(turnId, { type: "turn.completed", result: { status: "completed" } });
    },
    /** The local store statements an operation runs, BEGIN and COMMIT included. */
    async storeStatements<T>(operation: () => Promise<T>) {
      await settle();
      statements.length = 0;
      const result = await operation();
      return { result, statements: [...statements] };
    },
    apps,
    get runtime() {
      return runtime;
    },
    control,
    /**
     * The app quits and starts again: the harness worker and the runtime are new, while the
     * server and the local store keep their data. Native sessions can still resume.
     */
    async restart() {
      await settle();
      await runtime.dispose();
      unsubscribe();
      workerSessions.exited();
      open.clear();
      await host.dispose();
      runtime = createRuntime();
      await startHost();
      await runtime.start();
      await settle();
    },
    /** The controller verified another organization: commands for this one fail. */
    switchOrganization(id: string) {
      harness.activeOrganizationId = id;
    },
    nativeSessions: () => [...open.keys()],
    nativeContext: (sessionId: string) => open.get(sessionId)?.context,
    toolEndpoint: (sessionId: string) => open.get(sessionId)?.context.lease?.endpoint,
    synchronizations,
    async tick() {
      for (const interval of intervals) if (interval.milliseconds === 30_000) interval.callback();
      await settle();
    },
    scheduled: () => ({
      intervals: intervals.size,
      timers: timers.filter((timer) => !timer.cleared && timer.source === "runtime").length,
    }),
    closedOrganizations,
    logs,
    realtime,
    requestPosts,
    /** The statuses of the server requests the host closed, in order. */
    closedRequests,
    commands,
    changes,
    stillQueued,
    catalog,
    outage,
    hooks,
    settle,
    path,
    now: () => now,
    /** Moves the clock and runs due timers. */
    advance,
    ownerItem,
    revokeMessage: (id: string) => messages.delete(id),
    /** A teammate's reply in a thread, which wakes no agent. */
    threadReply(input: { conversationId: string; threadId: string; body: string }) {
      const id = crypto.randomUUID();
      messages.set(id, {
        id,
        conversationId: input.conversationId,
        threadId: input.threadId,
        conversationName: "Owner",
        conversationKind: "channel",
        author: { actorId: "member-actor", name: "Dana", kind: "member" },
        body: input.body,
        createdAt: iso(now),
      });
      return id;
    },
    answer(delivery: AgentRequestDelivery) {
      answers.push(delivery);
    },
    /** Turn commands, with the server turn context the host bound to each. */
    turns: () =>
      commands.flatMap((command) =>
        command.type === "turn"
          ? [{ ...command, context: tools.bind(command.context, command.turnId) }]
          : [],
      ),
    turnCommand,
    hostCalls: <M extends keyof HostApi>(method: M) =>
      control.calls.filter((call) => call.method === method),
    finished: (turnId: string) => control.turns.get(turnId)?.finished,
    status: (turnId: string) => control.turns.get(turnId)?.turn.status,
    /**
     * The native harness reports an event of the turn's session through the host. The host sends
     * turn.started itself when the turn command arrives. turn.completed ends the native turn, and
     * session.closed is the worker's exit.
     */
    async emit(turnId: string, body: HarnessEventBody) {
      const native = open.get(turnCommand(turnId).sessionId);
      if (body.type === "session.closed") await workerExited();
      else if (body.type === "turn.completed") native?.finish?.(body.result);
      else if (body.type !== "turn.started") native?.context.emit(body);
      await settle();
    },
    /** Native output outside our turns, such as a turn the harness started itself. */
    async nativeOutput(sessionId: string, body: HarnessEventBody) {
      open.get(sessionId)?.context.emit(body, "session");
      await settle();
    },
    /** The server admitted an owner message and the host claims its turn after a hint. */
    async message(input: OwnerMessageInput = {}) {
      const sent = ownerItem(input);
      const turn = control.queueTurn({ session: sent.session, items: [sent.item] });
      await runtime.sync();
      await settle();
      return { ...sent, turnId: turn.turn.id, sessionId: sent.session.id };
    },
    /** A realtime agent-work hint, after the hint window. */
    async hint() {
      runtime.hint();
      await advance(300);
    },
    async close() {
      await settle();
      unsubscribe();
      await runtime.dispose();
      await host.dispose().catch(() => {});
      store.close();
      await rm(accountDirectory, { recursive: true, force: true });
    },
  };
}

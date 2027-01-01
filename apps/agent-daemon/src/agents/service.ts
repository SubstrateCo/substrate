import { createDiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import {
  createAgentWorkRuntime,
  createAgentWorkServer,
  createHostApi,
  createServerCall,
  type AgentDirectory,
  type AgentWorkRuntime,
  type HarnessPort,
} from "@substrate/agent-host";
import { AgentWorkStore } from "@substrate/client-storage/agent-work";
import type {
  LocalToolRequest,
  WorkspaceApiRequest,
  WorkspaceApiResult,
} from "@substrate/contracts/agent-tools/mcp";
import type { AgentWorkChange } from "@substrate/contracts/agent-work/desktop";
import type { AgentWorkMethods } from "@substrate/contracts/agent-work/ipc";
import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import type { HarnessEvent } from "@substrate/contracts/harness-runtime";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import type {
  LocalMcpServers,
  LocalWorkspaces,
} from "../harness/controller/local-configuration.ts";
import { homedAgentsByOrganization } from "../harness/controller/local-configuration.ts";
import {
  DesktopSessionAuthority,
  HarnessAccessDenied,
} from "../session/desktop-session-authority.ts";
import { accountCall, createAccountResources, stopRuntime } from "./account-resources.ts";
import { dispatchAgentWork } from "./bridge/agent-work-bridge.ts";
import { createMemoryMetrics } from "./memory-metrics.ts";
import { agentWorkServiceMachine, type AgentWorkServiceState } from "./service-machine.ts";
import { aggregateUsage, bucketStarts, usageModelIds } from "./usage/aggregate.ts";
import type { PriceCatalog } from "./usage/pricing.ts";
import { Cause, Effect, Exit, Option, Scope } from "effect";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";

/**
 * One account's agent work: its local store, and a runtime for each organization that has
 * agents homed on this desktop. Agents run whichever organization the window shows.
 */
type Active = Effect.Success<ReturnType<typeof createAccountResources>> & {
  identity: string;
  generation: number;
  /** The session's active organization, which the window shows. */
  organizationId: string;
  scope: Scope.Closeable;
  memoryMetrics: ReturnType<typeof createMemoryMetrics>;
};

/**
 * Agent-work scopes that never give a host new work: activity text, a home host's own calls on its
 * own turns (that host acts on the call's result), and a desktop coming online or going offline.
 */
const scopesWithoutHostWork: ReadonlySet<string> = new Set([
  "activity",
  "host",
  "host-attention",
  "devices",
]);

async function storePath(accountDirectory: string) {
  await mkdir(accountDirectory, { recursive: true });
  const directory = join(await realpath(accountDirectory), ".substrate");
  const path = join(directory, "agent-work.sqlite");
  for (const managed of [directory, path]) {
    const stat = await lstat(managed).catch(() => undefined);
    if (stat?.isSymbolicLink())
      throw new Error("Local storage paths cannot contain symlinks or junctions.");
    if (!stat && managed === directory) await mkdir(directory, { recursive: true });
  }
  return path;
}

/** The agents of one organization, as that organization's runtime sees them. */
function agentDirectory(
  server: ReturnType<typeof createAgentWorkServer>,
  authority: DesktopSessionAuthority,
  organizationId: string,
): AgentDirectory {
  const all = async () =>
    (await server.catalog()).filter((agent) => agent.organizationId === organizationId);
  return {
    all,
    get: async (id) => (await all()).find((agent) => agent.id === id),
    invalidate() {
      authority.invalidateCatalog();
    },
  };
}

export function createAgentWorkService(options: {
  backend: string;
  installationId: string;
  device: { name: string; platform: string };
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
  authority: DesktopSessionAuthority;
  harness: HarnessPort;
  accountsDirectory: string;
  migrationsDirectory?: string;
  notify(change: AgentWorkChange): void;
  log: (message: string) => void;
  openStore?: (path: string, migrationsDirectory?: string) => Promise<AgentWorkStore>;
  resetConnections?: () => Promise<void>;
  createRuntime?: typeof createAgentWorkRuntime;
  usagePrices?: (ids: readonly string[]) => Promise<PriceCatalog | undefined>;
  blocked: () => boolean;
}) {
  const log = options.log;
  const openStore =
    options.openStore ??
    ((path: string, migrationsDirectory?: string) =>
      AgentWorkStore.open(path, migrationsDirectory));
  const createRuntime = options.createRuntime ?? createAgentWorkRuntime;
  const authority = options.authority;
  const sessionChanged = () => {
    authority.invalidate();
  };
  const call = createServerCall({
    backend: options.backend,
    fetchAPI: options.fetchAPI,
    onDenied: sessionChanged,
  });
  const server = createAgentWorkServer({
    call,
    installationId: options.installationId,
    catalog: () => authority.catalog(),
  });
  const host = createHostApi({ call, installationId: options.installationId });
  let active: Active | undefined;
  let ensuring: Promise<Active | undefined> | undefined;
  let stopping: Promise<void> | undefined;
  const retiringOrganizations = new Set<string>();
  let state: AgentWorkServiceState = "stopped";
  /** Realtime is live from its ready message until its connection changes. */
  let realtimeLive = false;
  /** Waits for an organization's next agent-work change. A change without one wakes them all. */
  const changeWaiters = new Set<{ organizationId: string; wake: () => void }>();
  function wakeChangeWaiters(organizationId?: string) {
    for (const waiter of changeWaiters)
      if (!organizationId || waiter.organizationId === organizationId) waiter.wake();
  }

  function transition(event: keyof typeof agentWorkServiceMachine.events) {
    const next = agentWorkServiceMachine.next(state, event);
    if (next === null) return false;
    state = next;
    return true;
  }

  const accepting = () => !options.blocked() && agentWorkServiceMachine.canFire(state, "stop");
  const available = (current: Active | undefined) =>
    active === current &&
    (state === "running" || (state === "verifying" && current?.generation === authority.generation))
      ? current
      : undefined;

  const retire = Effect.fn("desktopAgentWork.retire")(function* (current: Active) {
    transition("retire");
    yield* Scope.close(current.scope, Exit.void);
    if (active === current) active = undefined;
    transition("retired");
  });

  function createOrganizationRuntime(current: Active, organizationId: string) {
    return createRuntime(
      {
        organizationId,
        store: current.store,
        server,
        host,
        harness: options.harness,
        agents: agentDirectory(server, authority, organizationId),
        enabledApps: async () => (await authority.appSettings(organizationId)).enabledApps,
        now: () => Date.now(),
        log,
        recordAgentMetric: current.memoryMetrics.record,
        transportAvailable: () => !options.blocked(),
      },
      {
        notify: (change) => options.notify(change),
        device: options.device,
        every: current.every,
        later: current.later,
        realtimeLive: () => realtimeLive,
      },
    );
  }

  /**
   * Runs a runtime for each organization with agents homed here and for the active one, whose
   * claims also adopt agents without a home. Stops the runtimes of other organizations; their
   * work resumes when an agent is homed here again.
   */
  const reconcileRuntimes = Effect.fn("desktopAgentWork.reconcile")(function* (
    current: Active,
    generation: number,
  ) {
    const homed = homedAgentsByOrganization(yield* accountCall(() => authority.catalog()));
    const superseded = () =>
      active !== current || !accepting() || generation !== authority.generation;
    if (superseded()) return;
    if (!homed.has(current.organizationId)) homed.set(current.organizationId, []);
    const stopped = [...current.runtimes].filter(([organizationId]) => !homed.has(organizationId));
    for (const [organizationId] of stopped) {
      retiringOrganizations.add(organizationId);
      current.runtimes.delete(organizationId);
    }
    yield* Effect.forEach(
      stopped,
      ([organizationId, runtime]) =>
        stopRuntime(runtime, log).pipe(
          Effect.ensuring(Effect.sync(() => retiringOrganizations.delete(organizationId))),
        ),
      { concurrency: "unbounded", discard: true },
    );
    // A newer session may already name other organizations: the next check starts those.
    if (superseded()) return;
    const started = [...homed.keys()].flatMap((organizationId) => {
      if (current.runtimes.has(organizationId)) return [];
      const runtime = createOrganizationRuntime(current, organizationId);
      current.runtimes.set(organizationId, runtime);
      return [runtime];
    });
    yield* Effect.forEach(
      started,
      (runtime) =>
        accountCall(() => runtime.start()).pipe(
          Effect.catch(() => Effect.sync(() => log("Agent work could not start."))),
        ),
      { concurrency: "unbounded", discard: true },
    );
  });

  const open = Effect.fn("desktopAgentWork.open")(function* (generation: number) {
    const auth = yield* accountCall(() => authority.verify());
    if (!accepting() || generation !== authority.generation) return undefined;
    const identity = auth.accountKey;
    if (active?.identity === identity) {
      active.generation = generation;
      active.organizationId = auth.organizationId;
      yield* reconcileRuntimes(active, generation);
      return active;
    }
    if (active) yield* retire(active);
    if (!accepting() || generation !== authority.generation) return undefined;
    const accountDirectory = join(options.accountsDirectory, auth.accountKey);
    const scope = yield* Scope.make();
    return yield* Effect.gen(function* () {
      const resources = yield* createAccountResources({
        openStore: async () =>
          openStore(await storePath(accountDirectory), options.migrationsDirectory),
        resetConnections: options.resetConnections,
        heartbeat: () => server.heartbeat(),
        log,
      });
      const memoryMetrics = yield* Effect.acquireRelease(
        Effect.sync(() =>
          createMemoryMetrics({
            log: createDiagnosticLog(join(accountDirectory, "logs", "memory-metrics.log")),
            every: resources.every,
          }),
        ),
        (metrics) => Effect.sync(() => metrics.close()),
      );
      if (!accepting() || generation !== authority.generation) return undefined;
      authority.invalidateCatalog();
      const current = {
        ...resources,
        identity,
        generation,
        organizationId: auth.organizationId,
        scope,
        memoryMetrics,
      };
      active = current;
      yield* reconcileRuntimes(current, generation);
      if (!accepting() || generation !== authority.generation) return undefined;
      resources.startRetention();
      return current;
    }).pipe(
      Effect.provideService(Scope.Scope, scope),
      Effect.onExit((exit) => {
        if (Exit.isSuccess(exit) && exit.value) return Effect.void;
        if (active?.scope === scope) active = undefined;
        return Scope.close(scope, exit);
      }),
    );
  });

  /** Each organization's runtime, for work that is not tied to one organization. */
  const runtimesOf = (current: Active | undefined) => [...(current?.runtimes.values() ?? [])];
  const runtimeFor = (organizationId: string) => available(active)?.runtimes.get(organizationId);

  const verifyAccount = Effect.gen(function* () {
    while (accepting()) {
      const generation = authority.generation;
      let current: Active | undefined;
      const result = yield* Effect.exit(open(generation));
      if (Exit.isSuccess(result)) current = result.value;
      else {
        if (!accepting()) return undefined;
        const failure = Cause.findErrorOption(result.cause);
        const cause = Option.isSome(failure) ? failure.value.cause : undefined;
        if (cause instanceof HarnessAccessDenied) {
          const denied = cause.invalidatedGeneration ?? generation;
          if (denied !== authority.generation) continue;
          if (active) yield* retire(active);
          if (denied !== authority.generation) continue;
          if (accepting()) transition("unavailable");
          return undefined;
        } else {
          if (generation !== authority.generation) continue;
          log("Could not verify the session for agent work.");
          current = active;
        }
      }
      if (!accepting()) return undefined;
      if (generation !== authority.generation) continue;
      transition(current ? "ready" : "unavailable");
      return current;
    }
    return undefined;
  });

  function ensure() {
    if (!accepting()) return Promise.resolve(undefined);
    if (ensuring) return ensuring;
    if (!transition("recheck")) transition("check");
    ensuring = Effect.runPromise(verifyAccount).finally(() => {
      ensuring = undefined;
    });
    return ensuring;
  }

  /**
   * The renderer's bridge names agents and turns, not organizations: each call goes to the
   * runtime of the organization that has the agent or ran the turn.
   */
  async function requiredRuntimes() {
    const current = available(await ensure());
    if (!current) throw new Error("Agent work is unavailable. Sign in and try again.");
    return runtimesOf(current);
  }
  async function firstRuntime<T>(run: (runtime: AgentWorkRuntime) => Promise<T>) {
    const runtimes = await requiredRuntimes();
    let failure = new Error("No agents run on this desktop.");
    for (const runtime of runtimes) {
      try {
        return await run(runtime);
      } catch (error) {
        if (error instanceof Error) failure = error;
      }
    }
    throw failure;
  }
  async function allRuntimes<T>(run: (runtime: AgentWorkRuntime) => Promise<T[]>) {
    return (await Promise.all((await requiredRuntimes()).map(run))).flat();
  }

  const usage: AgentWorkMethods["usage"] = async ({ organizationId, days }) => {
    const current = available(await ensure());
    if (!current || !accepting())
      throw new Error("Agent work is unavailable. Sign in and try again.");
    const auth = await authority.verify();
    const authorized = () =>
      accepting() &&
      available(active) === current &&
      current.generation === authority.generation &&
      current.identity === auth.accountKey &&
      current.organizationId === auth.organizationId &&
      organizationId === auth.organizationId;
    if (!authorized()) throw new Error("Agent work is unavailable. Sign in and try again.");
    const now = Date.now();
    const since = bucketStarts(days, now)[0]!;
    const rows = await current.store.events.usage(organizationId, since, now + 1);
    if (!authorized()) throw new Error("Agent work is unavailable. Sign in and try again.");
    const ids = usageModelIds(rows);
    const prices = ids.length ? await options.usagePrices?.(ids) : undefined;
    if (!authorized()) throw new Error("Agent work is unavailable. Sign in and try again.");
    return aggregateUsage(rows, days, now, prices);
  };

  /** The account's store, for an organization with agents here or the active one. */
  async function organizationStore(organizationId: string, accountKey?: string) {
    const current = available(await ensure());
    if (
      !current ||
      (accountKey !== undefined && current.identity !== accountKey) ||
      (current.organizationId !== organizationId && !current.runtimes.has(organizationId))
    )
      throw new Error("Agent work is unavailable. Sign in and try again.");
    return current.store;
  }

  const mcpServers: LocalMcpServers = {
    forAgent: async (organizationId, agentId) =>
      (await organizationStore(organizationId)).mcpConnections.forAgent(organizationId, agentId),
  };
  /** The account's MCP connections for an organization with agents here or the active one. */
  const mcpConnections = async (organizationId: string) =>
    (await organizationStore(organizationId)).mcpConnections;

  const workspaces: LocalWorkspaces = {
    get: async (organizationId, agentId) =>
      (await organizationStore(organizationId)).workspaces.get(organizationId, agentId),
    async set(organizationId, agentId, path, accountKey) {
      await (
        await organizationStore(organizationId, accountKey)
      ).workspaces.set(organizationId, agentId, path, Date.now());
      runtimeFor(organizationId)?.agentsChanged();
    },
  };

  return {
    mcpServers,
    mcpConnections,
    workspaces,
    start() {
      if (options.blocked()) return;
      if (transition("start")) void ensure();
      else transition("restart");
    },
    stop() {
      transition("cancelRestart");
      if (stopping) return stopping;
      if (!transition("stop")) return Promise.resolve();
      stopping = (async () => {
        await ensuring;
        if (active) await Effect.runPromise(retire(active));
      })().finally(() => {
        stopping = undefined;
        if (transition("restarted")) void ensure();
        else transition("stopped");
      });
      return stopping;
    },
    onRealtime(event: RealtimeUpdate) {
      if (event.type === "status") realtimeLive &&= event.status === "connected";
      if (event.type === "ready") realtimeLive = true;
      // A connection change may have lost hints: waiters read now, then poll if it is down.
      if (event.type === "status" || event.type === "ready") wakeChangeWaiters();
      if (event.type === "change" && event.domain === "agent-work" && event.scope !== "activity")
        wakeChangeWaiters(event.workOrganizationId);
      if (!accepting()) return;
      if (event.type === "status" && event.status === "forbidden") {
        sessionChanged();
        void ensure();
      }
      // A hint without a workspace reaches every organization's runtime.
      const each = (run: (runtime: AgentWorkRuntime) => void) => (current?: Active) => {
        if (available(current)) for (const runtime of runtimesOf(current)) run(runtime);
      };
      const of =
        (organizationId: string | undefined, run: (runtime: AgentWorkRuntime) => void) =>
        (current?: Active) => {
          if (!organizationId) return each(run)(current);
          const runtime = available(current)?.runtimes.get(organizationId);
          if (runtime) run(runtime);
        };
      const resync = async (current?: Active) => {
        if (!available(current)) return;
        await Promise.all(
          runtimesOf(current).map((runtime) => runtime.sync({ agentsChanged: true })),
        );
      };
      if (event.type === "ready") {
        authority.invalidate("reconnect");
        void ensure().then(resync);
      }
      if (event.type !== "change") return;
      const appsChanged = event.domain === "organization";
      if (event.domain === "session" || event.domain === "access" || appsChanged) sessionChanged();
      if (event.domain === "access") void ensure();
      if (event.domain === "agents") {
        authority.invalidateCatalog();
        void ensure()
          .then(
            each((runtime) => {
              runtime.agentsChanged();
              runtime.hint();
            }),
          )
          .catch(() => log("Could not check where agents run."));
      }
      const createsHostWork =
        event.domain === "agent-work" && !(event.scope && scopesWithoutHostWork.has(event.scope));
      if (createsHostWork)
        void ensure().then(of(event.workOrganizationId, (runtime) => runtime.hint()));
      if (event.domain === "session" || appsChanged) void ensure().then(resync);
    },
    onHarnessEvent(event: HarnessEvent) {
      const runtime = active?.runtimes.get(event.organizationId);
      if (runtime) {
        runtime.onHarnessEvent(event);
        return;
      }
      if (retiringOrganizations.has(event.organizationId)) return;
      if (active && (state === "running" || state === "verifying"))
        log("Harness event has no organization runtime.");
    },
    async observeToolCall(
      request: WorkspaceApiRequest,
      result: WorkspaceApiResult,
      decided?: { requestId: string },
    ) {
      const runtime = active?.runtimes.get(request.organizationId);
      if (!runtime) {
        log("Tool result has no organization runtime.");
        throw new Error("Tool result could not be recorded. Do not retry this call.");
      }
      try {
        await runtime.observeToolCall(request, result, decided);
      } catch (error) {
        log("Tool result could not be recorded.");
        throw error;
      }
    },
    requestStatus(organizationId: string, requestId: string) {
      return server.requestStatus(organizationId, requestId);
    },
    /**
     * Resolves at the organization's next agent-work change, or after milliseconds. Null while
     * realtime is not live, as a hint may not arrive.
     */
    nextChange(organizationId: string, milliseconds: number) {
      if (!realtimeLive) return null;
      return new Promise<void>((resolve) => {
        const waiter = {
          organizationId,
          wake() {
            clearTimeout(timer);
            changeWaiters.delete(waiter);
            resolve();
          },
        };
        const timer = setTimeout(() => waiter.wake(), milliseconds);
        changeWaiters.add(waiter);
      });
    },
    awaitApproval(request: WorkspaceApiRequest, requestId: string) {
      return runtimeFor(request.organizationId)?.awaitApproval(request, requestId) ?? null;
    },
    async handleLocalTool(request: LocalToolRequest): Promise<WorkspaceApiResult> {
      const runtime = runtimeFor(request.organizationId);
      if (!runtime)
        return {
          success: false,
          error: { code: "UNAVAILABLE", message: "Agent work is not running." },
        };
      return runtime.handleLocalTool(request);
    },
    async call(method: string, value?: IpcValue) {
      return dispatchAgentWork(
        {
          memoryList: (id) => firstRuntime((runtime) => runtime.memoryList(id)),
          memoryUpdate: (id, text) => firstRuntime((runtime) => runtime.memoryUpdate(id, text)),
          memoryRemove: (id) => firstRuntime((runtime) => runtime.memoryRemove(id)),
          turnEvents: (id, after) => firstRuntime((runtime) => runtime.turnEvents(id, after)),
          turnRuns: (id) => allRuntimes((runtime) => runtime.turnRuns(id)),
          homedAgents: () => allRuntimes((runtime) => runtime.homedAgents()),
          usage,
        },
        method,
        value,
      );
    },
  };
}

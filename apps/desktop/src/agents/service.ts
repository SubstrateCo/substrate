import {
  createAgentWorkRuntime,
  createTranscriptRetention,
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
import { marketplaceExaUrl } from "@substrate/contracts/agents/marketplace";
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
import { dispatchAgentWork } from "./bridge/agent-work-bridge.ts";
import { agentWorkServiceMachine, type AgentWorkServiceState } from "./service-machine.ts";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";

/**
 * One account's agent work: its local store, and a runtime for each organization that has
 * agents homed on this desktop. Agents run whichever organization the window shows.
 */
interface Active {
  identity: string;
  generation: number;
  /** The session's active organization, which the window shows. */
  organizationId: string;
  store: AgentWorkStore;
  runtimes: Map<string, AgentWorkRuntime>;
  /** Stops the installation's heartbeat and the account's transcript retention. */
  stopTimers: () => void;
}

/** The device is the installation's, so one heartbeat renews the leases of every organization. */
const heartbeatMs = 60_000;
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
  log?: (message: string) => void;
  openStore?: (path: string, migrationsDirectory?: string) => Promise<AgentWorkStore>;
  createRuntime?: typeof createAgentWorkRuntime;
}) {
  const log = options.log ?? (() => {});
  const openStore =
    options.openStore ??
    ((path: string, migrationsDirectory?: string) =>
      AgentWorkStore.open(path, migrationsDirectory));
  const createRuntime = options.createRuntime ?? createAgentWorkRuntime;
  const authority = options.authority;
  const sessionChanged = () => {
    authority.invalidate();
  };
  const call = createServerCall({ ...options, onDenied: sessionChanged });
  const server = createAgentWorkServer({
    call,
    installationId: options.installationId,
    catalog: () => authority.catalog(),
  });
  const host = createHostApi({ call, installationId: options.installationId });
  let active: Active | undefined;
  let ensuring: Promise<Active | undefined> | undefined;
  let stopping: Promise<void> | undefined;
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

  const accepting = () => agentWorkServiceMachine.canFire(state, "stop");
  const available = (current: Active | undefined) =>
    active === current &&
    (state === "running" || (state === "verifying" && current?.generation === authority.generation))
      ? current
      : undefined;

  async function stopRuntime(runtime: AgentWorkRuntime) {
    await runtime.shutdown().catch(() => log("Agent work could not stop cleanly."));
  }

  async function retire(current: Active) {
    transition("retire");
    current.stopTimers();
    await Promise.all([...current.runtimes.values()].map(stopRuntime));
    current.runtimes.clear();
    if (active === current) active = undefined;
    current.store.close();
    transition("retired");
  }

  function createOrganizationRuntime(store: AgentWorkStore, organizationId: string) {
    return createRuntime(
      {
        organizationId,
        store,
        server,
        host,
        harness: options.harness,
        agents: agentDirectory(server, authority, organizationId),
        enabledApps: async () => (await authority.appSettings(organizationId)).enabledApps,
        now: () => Date.now(),
        log,
      },
      {
        notify: (change) => options.notify(change),
        device: options.device,
        every(callback, milliseconds) {
          const timer = setInterval(callback, milliseconds);
          return () => clearInterval(timer);
        },
        later(callback, milliseconds) {
          const timer = setTimeout(callback, milliseconds);
          return () => clearTimeout(timer);
        },
        realtimeLive: () => realtimeLive,
      },
    );
  }

  /**
   * Runs a runtime for each organization with agents homed here and for the active one, whose
   * claims also adopt agents without a home. Stops the runtimes of other organizations; their
   * work resumes when an agent is homed here again.
   */
  async function reconcileRuntimes(current: Active, generation: number) {
    const homed = homedAgentsByOrganization(await authority.catalog());
    const superseded = () =>
      active !== current || !accepting() || generation !== authority.generation;
    if (superseded()) return;
    if (!homed.has(current.organizationId)) homed.set(current.organizationId, []);
    const stopped = [...current.runtimes].filter(([organizationId]) => !homed.has(organizationId));
    for (const [organizationId] of stopped) current.runtimes.delete(organizationId);
    await Promise.all(stopped.map(([, runtime]) => stopRuntime(runtime)));
    // A newer session may already name other organizations: the next check starts those.
    if (superseded()) return;
    const started = [...homed.keys()].flatMap((organizationId) => {
      if (current.runtimes.has(organizationId)) return [];
      const runtime = createOrganizationRuntime(current.store, organizationId);
      current.runtimes.set(organizationId, runtime);
      return [runtime];
    });
    await Promise.all(
      started.map((runtime) => runtime.start().catch(() => log("Agent work could not start."))),
    );
  }

  async function open(generation: number): Promise<Active | undefined> {
    const auth = await authority.verify();
    if (!accepting() || generation !== authority.generation) return undefined;
    const identity = auth.accountKey;
    if (active?.identity === identity) {
      active.generation = generation;
      active.organizationId = auth.organizationId;
      await reconcileRuntimes(active, generation);
      return active;
    }
    if (active) await retire(active);
    if (!accepting() || generation !== authority.generation) return undefined;
    const accountDirectory = join(options.accountsDirectory, auth.accountKey);
    const store = await openStore(await storePath(accountDirectory), options.migrationsDirectory);
    if (!accepting() || generation !== authority.generation) {
      store.close();
      return undefined;
    }
    authority.invalidateCatalog();
    const runtimes = new Map<string, AgentWorkRuntime>();
    const heartbeat = setInterval(() => {
      if (runtimes.size) void server.heartbeat().catch(() => log("Could not reach the server."));
    }, heartbeatMs);
    const retention = createTranscriptRetention({
      store,
      later(callback, milliseconds) {
        const timer = setTimeout(callback, milliseconds);
        return () => clearTimeout(timer);
      },
      now: () => Date.now(),
      liveTurnIds: () => [...runtimes.values()].flatMap((runtime) => runtime.liveTurnIds()),
      log,
    });
    active = {
      identity,
      generation,
      organizationId: auth.organizationId,
      store,
      runtimes,
      stopTimers: () => {
        clearInterval(heartbeat);
        retention.stop();
      },
    };
    await reconcileRuntimes(active, generation);
    void retention.start();
    return active;
  }

  /** Each organization's runtime, for work that is not tied to one organization. */
  const runtimesOf = (current: Active | undefined) => [...(current?.runtimes.values() ?? [])];
  const runtimeFor = (organizationId: string) => available(active)?.runtimes.get(organizationId);

  function ensure() {
    if (!accepting()) return Promise.resolve(undefined);
    if (ensuring) return ensuring;
    if (!transition("recheck")) transition("check");
    ensuring = (async () => {
      while (accepting()) {
        const generation = authority.generation;
        let current: Active | undefined;
        try {
          current = await open(generation);
        } catch (error: unknown) {
          if (!accepting()) return undefined;
          if (generation !== authority.generation) continue;
          if (error instanceof HarnessAccessDenied) {
            if (active) await retire(active);
          } else {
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
    })().finally(() => {
      ensuring = undefined;
    });
    return ensuring;
  }

  /**
   * The renderer's bridge names agents and turns, not organizations: each call goes to the
   * runtime of the organization that has the agent or ran the turn.
   */
  async function required() {
    const current = available(await ensure());
    if (!current) throw new Error("Agent work is unavailable. Sign in and try again.");
    const runtimes = runtimesOf(current);
    async function first<T>(run: (runtime: AgentWorkRuntime) => Promise<T>) {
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
    const all = async <T>(run: (runtime: AgentWorkRuntime) => Promise<T[]>) =>
      (await Promise.all(runtimes.map(run))).flat();
    return {
      memoryList: (agentId: string) => first((runtime) => runtime.memoryList(agentId)),
      memoryUpdate: (id: string, text: string) =>
        first((runtime) => runtime.memoryUpdate(id, text)),
      memoryRemove: (id: string) => first((runtime) => runtime.memoryRemove(id)),
      turnEvents: (turnId: string, after?: number) =>
        first((runtime) => runtime.turnEvents(turnId, after)),
      turnRuns: (turnId: string) => all((runtime) => runtime.turnRuns(turnId)),
      homedAgents: () => all((runtime) => runtime.homedAgents()),
    };
  }

  /** The account's store, for an organization with agents here or the active one. */
  async function organizationStore(organizationId: string) {
    const current = available(await ensure());
    if (
      !current ||
      (current.organizationId !== organizationId && !current.runtimes.has(organizationId))
    )
      throw new Error("Agent work is unavailable. Sign in and try again.");
    return current.store;
  }

  const mcpServers: LocalMcpServers = {
    forAgent: async (organizationId, agentId) =>
      (await organizationStore(organizationId)).mcpConnections.forAgent(organizationId, agentId),
    async installExa(organizationId, agentId) {
      const store = (await organizationStore(organizationId)).mcpConnections;
      const id = `marketplace-exa-${agentId}`;
      // Each instance owns its connection reference; never replace another connection or its secrets.
      const existing = await store.get(organizationId, id);
      if (
        existing &&
        (existing.connection.transport !== "http" ||
          existing.connection.url !== marketplaceExaUrl ||
          existing.connection.auth.type !== "none")
      )
        throw new Error(
          "The bundled Exa connection was customized. Review it in MCP settings; it has not been replaced.",
        );
      if (!existing)
        await store.save(
          organizationId,
          {
            id,
            name: "Exa",
            transport: "http",
            url: marketplaceExaUrl,
            auth: { type: "none" },
          },
          Date.now(),
        );
      await store.setAgent(organizationId, agentId, id, true, Date.now());
    },
  };
  /** The active organization's MCP connections. Fails for any other organization. */
  const mcpConnections = async (organizationId: string) =>
    (await organizationStore(organizationId)).mcpConnections;

  const workspaces: LocalWorkspaces = {
    get: async (organizationId, agentId) =>
      (await organizationStore(organizationId)).workspaces.get(organizationId, agentId),
    async set(organizationId, agentId, path) {
      await (
        await organizationStore(organizationId)
      ).workspaces.set(organizationId, agentId, path, Date.now());
      runtimeFor(organizationId)?.agentsChanged();
    },
  };

  return {
    mcpServers,
    mcpConnections,
    workspaces,
    start() {
      if (transition("start")) void ensure();
      else transition("restart");
    },
    stop() {
      transition("cancelRestart");
      if (stopping) return stopping;
      if (!transition("stop")) return Promise.resolve();
      stopping = (async () => {
        await ensuring;
        if (active) await retire(active);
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
          runtimesOf(current).map((runtime) => {
            runtime.agentsChanged();
            return runtime.sync();
          }),
        );
      };
      if (event.type === "ready") {
        sessionChanged();
        authority.invalidateCatalog();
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
      active?.runtimes.get(event.organizationId)?.onHarnessEvent(event);
    },
    observeToolCall(
      request: WorkspaceApiRequest,
      result: WorkspaceApiResult,
      decided?: { requestId: string },
    ) {
      return active?.runtimes
        .get(request.organizationId)
        ?.observeToolCall(request, result, decided);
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
      return dispatchAgentWork(await required(), method, value);
    },
  };
}

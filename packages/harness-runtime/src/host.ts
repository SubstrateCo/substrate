import {
  harnessKinds,
  harnessConfigurationSchema,
  type HarnessAgent,
  type HarnessCommand,
  type HarnessCommandResult,
  type HarnessConfiguration,
  type HarnessEvent,
  type HarnessEventBody,
  type HarnessHost,
  type HarnessKind,
  type HarnessLocalScope,
  type HarnessSessionRef,
  type ToolProvider,
  type TurnResult,
} from "@substrate/contracts/harness-runtime";

import type { AcpDiagnosticLog } from "./acp/connection/diagnostics.ts";
import { inspectAgent, requireAgent } from "./acp/detect/detect.ts";
import { openAcpPeer } from "./acp/index.ts";
import type { HostTools } from "./adapters/tool-label.ts";
import type {
  AdapterContext,
  EventScope,
  NativeAdapter,
  ResolvedMcpServer,
} from "./adapters/types.ts";
import { materialize, writeAgentFiles } from "./agent-folder/config.ts";
import {
  deleteNativeSkill,
  saveNativeSkill,
  scanNativeSkills,
} from "./agent-folder/native-config.ts";
import { agentFolders, prefixFilePath, prunePrefixFiles } from "./agent-folder/prefix-files.ts";
import * as skillPackages from "./agent-folder/skill-packages.ts";
import { skillUpdateDue } from "./agent-folder/skill-updates.ts";
import { HarnessError } from "./errors.ts";
import { inspectHarness } from "./install/inspection.ts";
import { createInstalls, type InstallOptions, type Installs } from "./install/jobs.ts";
import { createUpdateChecks, type UpdateChecks } from "./install/updates.ts";
import {
  createMcpProxy,
  type McpCredentialSource,
  type McpProxy,
  type McpProxyLease,
} from "./mcp/mcp-proxy.ts";
import { createStartupMcp, type McpLease } from "./mcp/mcp.ts";
import { discoverModels } from "./models/discover.ts";
import { agentDirectory, keeperDirectory, safeId, safePath, workspaceDirectory } from "./paths.ts";
import { resetSearchPath, searchPath } from "./process/shell-path.ts";
import { connectHarness, harnessDefinitions, type HarnessDefinition } from "./registry.ts";
import {
  nativeSessionMachine,
  transitionSession,
  type NativeSessionState,
} from "./session-machine.ts";
import { createSignIns, type SignInOptions, type SignIns } from "./sign-in.ts";
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";

/** Native sessions stay open this long after their last turn, then the reaper closes them. */
export const sessionKeepAliveMs = 3 * 60 * 1000;
const interruptGraceMs = 15_000;

type CloseReason = Extract<HarnessEventBody, { type: "session.closed" }>["reason"];

export type ConnectNative = (
  harness: HarnessKind,
  context: AdapterContext,
  prefix: string,
  resumeId?: string,
) => Promise<NativeAdapter>;

export interface HostClock {
  now(): number;
  /** Runs callback once after milliseconds. The timer does not keep the process alive. */
  later(callback: () => void, milliseconds: number): () => void;
}

const systemClock: HostClock = {
  now: () => Date.now(),
  later(callback, milliseconds) {
    const timer = setTimeout(callback, milliseconds);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

export interface HarnessHostOptions<Binding = unknown> {
  accountDirectory: string;
  log?: AcpDiagnosticLog;
  onAuthChange?: (harness: HarnessKind) => void;
  /**
   * The host's tools. Sessions of agents with tools get an MCP lease that serves them during
   * each turn. Without a provider, sessions get no host MCP server.
   */
  tools?: ToolProvider<Binding>;
  keepAliveMs?: number;
  interruptGraceMs?: number;
  /** Test seam. Defaults to the registry's native adapters and executable resolution. */
  connect?: ConnectNative;
  /**
   * The secret headers and environment of the agent's MCP connections. Without it, connections
   * that need credentials are left out of sessions.
   */
  credentials?: McpCredentialSource;
  /** Test seam. Defaults to the system clock. */
  clock?: HostClock;
  /** Test seam. Defaults to ACP peers of detected agents. */
  signIn?: Partial<Omit<SignInOptions, "cwd">>;
  /** Test seam. Defaults to the vendor commands and the device's PATH. */
  install?: Partial<Omit<InstallOptions, "cwd" | "isBusy">>;
  /** Test seam. Defaults to the URLs the CLIs check for their latest release. */
  updates?: UpdateChecks;
}

export interface RuntimeHarnessHost extends HarnessHost {
  /**
   * Interrupts and closes every session of the organization, whichever organization is
   * configured last. Each live turn ends with turn.completed before its session.closed.
   */
  closeOrganization(organizationId: string): Promise<void>;
  /** Starts the agent's sign-in method. Credentials stay in the agent's own store. */
  signIn: SignIns["start"];
  readSignIn(input: Parameters<SignIns["read"]>[0]): Promise<ReturnType<SignIns["read"]>>;
  sendSignInInput(input: Parameters<SignIns["write"]>[0]): Promise<void>;
  cancelSignIn: SignIns["cancel"];
  signOut: SignIns["signOut"];
  /**
   * Runs the vendor's install command, or the CLI's own update command. Refused while sessions
   * of the harness are open; new sessions of it wait until the job ends.
   */
  installHarness: Installs["start"];
  readInstall(input: Parameters<Installs["read"]>[0]): Promise<ReturnType<Installs["read"]>>;
  cancelInstall: Installs["cancel"];
}

const nativeCloseWaitMs = 2_000;

interface LiveTurn {
  turnId: string;
  generation: number;
  settled: Promise<void>;
  force(result: TurnResult): void;
  cancelInterrupt?: () => void;
}

interface SessionLifecycle {
  state: NativeSessionState;
  reason?: CloseReason;
  lease?: McpLease;
  /** Proxy routes to the session's credentialed MCP connections. */
  routes?: McpProxyLease[];
  closed?: Promise<void>;
}

/** Ends the session's access to Substrate's tools and to its proxied MCP connections. */
function release(lifecycle: SessionLifecycle) {
  lifecycle.lease?.revoke();
  for (const route of lifecycle.routes ?? []) route.revoke();
}

interface OpeningSession {
  lifecycle: SessionLifecycle;
  organizationId: string;
  agentId: string;
  promise: Promise<HarnessSessionRef>;
}

interface LiveSession extends SessionLifecycle {
  ref: HarnessSessionRef;
  agent: HarnessAgent;
  adapter: NativeAdapter;
  epoch: number;
  mcpServers: string;
  workspace?: string;
  turn?: LiveTurn;
  idleSince: number;
  /** The session's agent or keeper folder, and its prefix file in it. */
  folder: string;
  prefixFile: string;
}

interface SessionHolder {
  live?: LiveSession;
}

function sessionDefinition(agent: HarnessAgent, folder: HarnessSessionRef["folder"]) {
  const { managedSkills: _skills, tools, ...rest } = agent;
  return JSON.stringify({ ...rest, tools: tools?.[folderKind(folder)] ?? null });
}

function folderKind(folder: HarnessSessionRef["folder"]) {
  if (folder === "main") return "main";
  return "keeper";
}

function bindTurn<Binding>(
  provider: ToolProvider<Binding>,
  command: Extract<HarnessCommand, { type: "turn" }>,
): Binding {
  try {
    return provider.bind(command.context, command.turnId);
  } catch (error) {
    throw new HarnessError("invalid-turn-context", "Turn context belongs to another turn.", {
      cause: error,
    });
  }
}

const failedTurn: TurnResult = {
  status: "failed",
  error: "Native turn failed. Check native authentication and configuration.",
};

export async function createHarnessHost<Binding = unknown>(
  options: HarnessHostOptions<Binding>,
): Promise<RuntimeHarnessHost> {
  await mkdir(options.accountDirectory, { recursive: true });
  const accountDirectory = await realpath(options.accountDirectory);
  const configurations = new Map<string, HarnessConfiguration>();
  const keepAliveMs = options.keepAliveMs ?? sessionKeepAliveMs;
  const graceMs = options.interruptGraceMs ?? interruptGraceMs;
  const clock = options.clock ?? systemClock;
  const provider = options.tools;
  const mcp = provider ? await createStartupMcp(provider) : undefined;
  const credentials = options.credentials;
  let proxy: Promise<McpProxy> | undefined;
  const hostTools: HostTools | undefined = provider && {
    server: provider.server.name,
    title: (tool) => provider.describe(tool)?.title,
  };
  const listeners = new Set<(event: HarnessEvent) => void>();
  const sessions = new Map<string, LiveSession>();
  const opening = new Map<string, OpeningSession>();
  const changingFiles = new Set<string>();
  let disposed = false;
  let disposal: Promise<void> | undefined;
  const modelDiscovery = new AbortController();
  const connectNative: ConnectNative =
    options.connect ??
    ((harness, context, prefix, resumeId) =>
      connectHarness(harness, context, prefix, resumeId, options.log));
  const signIns = createSignIns({
    cwd: accountDirectory,
    openPeer: (launch, input) => openAcpPeer(launch, { ...input, log: options.log }),
    requireAgent,
    log: options.log,
    ...options.signIn,
  });
  /** Open or opening sessions of the harness. An opening session of an unknown agent counts. */
  function harnessBusy(harness: HarnessKind) {
    for (const live of sessions.values()) if (live.agent.harness === harness) return true;
    for (const entry of opening.values()) {
      const agent = configurations
        .get(entry.organizationId)
        ?.agents.find((candidate) => candidate.id === entry.agentId);
      if (!agent || agent.harness === harness) return true;
    }
    return false;
  }
  const installs = createInstalls({
    cwd: accountDirectory,
    searchPath,
    resetSearchPath,
    inspect: (harness) => inspectAgent(harness),
    isBusy: harnessBusy,
    ...options.install,
  });
  const updateChecks = options.updates ?? createUpdateChecks({ signal: modelDiscovery.signal });
  const assertOpen = () => {
    if (disposed) throw new HarnessError("disposed", "Harness host is disposed.");
  };

  function notifyIgnoringListenerFailure(
    listener: (event: HarnessEvent) => void,
    event: HarnessEvent,
  ) {
    try {
      listener(event);
    } catch {}
  }
  function publish(event: HarnessEvent) {
    for (const listener of listeners) notifyIgnoringListenerFailure(listener, event);
  }
  function emit(
    scope: { sessionId: string; organizationId: string },
    body: HarnessEventBody,
    turn?: LiveTurn,
  ) {
    publish({
      ...body,
      sessionId: scope.sessionId,
      organizationId: scope.organizationId,
      turnId: turn?.turnId ?? null,
      generation: turn?.generation ?? null,
      timestamp: clock.now(),
    });
  }

  async function directory(scope: HarnessLocalScope) {
    assertOpen();
    if (!harnessKinds.includes(scope.harness))
      throw new HarnessError("invalid-harness", "Unknown harness.");
    safeId(scope.organizationId);
    safeId(scope.agentId);
    const configuration = configurations.get(scope.organizationId);
    if (!configuration?.agents.some((agent) => agent.id === scope.agentId))
      throw new HarnessError("agent-not-found", "Agent is not configured in this organization.");
    const path = await safePath(
      accountDirectory,
      join("orgs", scope.organizationId, scope.agentId),
    );
    if ((await realpath(path)) !== path)
      throw new HarnessError("unsafe-path", "Agent folder is not canonical.");
    return path;
  }

  async function packageDirectory(scope: HarnessLocalScope) {
    const root = await directory(scope);
    if (
      !configurations
        .get(scope.organizationId)
        ?.agents.some((agent) => agent.id === scope.agentId && agent.harness === scope.harness)
    )
      throw new HarnessError("invalid-harness", "Use this agent's configured harness.");
    return root;
  }

  async function changeFiles<T>(scope: HarnessLocalScope, action: (root: string) => Promise<T>) {
    const key = `${scope.organizationId}/${scope.agentId}`;
    if (changingFiles.has(key)) throw new HarnessError("session-closing", "Skill files are busy.");
    changingFiles.add(key);
    try {
      const root = await packageDirectory(scope);
      const live = [...sessions.values()].filter(
        (session) =>
          session.ref.organizationId === scope.organizationId &&
          session.ref.agentId === scope.agentId,
      );
      if (
        live.some((session) => session.turn) ||
        [...opening.values()].some(
          (session) =>
            session.organizationId === scope.organizationId && session.agentId === scope.agentId,
        )
      )
        throw new HarnessError("turn-active", "Wait until this agent is idle to change skills.");
      await Promise.all(live.map((session) => closeSession(session, "configuration")));
      return await action(root);
    } finally {
      changingFiles.delete(key);
    }
  }

  /** Prefix files of the folder that no open session uses (owner decision D6). */
  async function prunePrefixes(folder: string) {
    const used = new Set<string>();
    for (const live of sessions.values()) if (live.folder === folder) used.add(live.prefixFile);
    await prunePrefixFiles(folder, used, clock.now()).catch(() => 0);
  }

  /** Closes a session once. Callers during the close wait for the same close. */
  async function closeSession(live: LiveSession, reason: CloseReason) {
    if (live.closed) return live.closed;
    if (sessions.get(live.ref.id) !== live) return;
    if (live.state !== "closing") transitionSession(live, "close");
    live.reason ??= reason;
    live.closed = (async () => {
      release(live);
      try {
        await live.adapter.disconnect();
      } finally {
        live.turn?.force({ status: "failed", error: "The native session closed." });
        await live.turn?.settled;
        transitionSession(live, "disconnected");
        sessions.delete(live.ref.id);
        void prunePrefixes(live.folder);
        emit(
          { sessionId: live.ref.id, organizationId: live.ref.organizationId },
          { type: "session.closed", reason: live.reason! },
        );
      }
    })();
    return live.closed;
  }

  /**
   * Adds the vault's secrets to the agent's connections. A credentialed remote connection goes
   * through the loopback proxy, which adds its credentials per request; the harness gets only a
   * route and a session token. A connection whose secrets are unavailable is left out.
   */
  async function resolveMcpServers(
    command: Extract<HarnessCommand, { type: "open" }>,
    routes: McpProxyLease[],
    notice: (body: HarnessEventBody) => void,
  ): Promise<ResolvedMcpServer[]> {
    const resolved: ResolvedMcpServer[] = [];
    const leftOut = (name: string, reason: string) =>
      notice({
        type: "error",
        code: "mcp-unavailable",
        message: `${name} was left out: ${reason}`,
      });
    for (const server of command.mcpServers) {
      if (server.credentials && !credentials) {
        leftOut(server.name, "its credentials are not available here.");
        continue;
      }
      if (server.transport === "stdio") {
        const environment = { ...server.environment };
        if (server.credentials) {
          const secrets = await credentials!({
            organizationId: command.organizationId,
            connectionId: server.id,
          }).catch(() => undefined);
          if (secrets?.status !== "ready") {
            leftOut(server.name, "its saved secrets could not be read.");
            continue;
          }
          Object.assign(environment, secrets.environment);
        }
        resolved.push({
          name: server.name,
          transport: "stdio",
          command: server.command,
          args: server.args ?? [],
          environment,
        });
        continue;
      }
      if (!server.credentials) {
        resolved.push({
          name: server.name,
          transport: server.transport,
          url: server.url,
          headers: server.headers ?? {},
        });
        continue;
      }
      proxy ??= createMcpProxy(credentials!);
      const route = (await proxy).issue({
        organizationId: command.organizationId,
        connectionId: server.id,
        name: server.name,
        transport: server.transport,
        url: server.url,
        headers: server.headers ?? {},
      });
      routes.push(route);
      resolved.push({
        name: server.name,
        transport: server.transport,
        url: route.url,
        headers: { Authorization: `Bearer ${route.token}` },
      });
    }
    return resolved;
  }

  async function open(
    command: Extract<HarnessCommand, { type: "open" }>,
    lifecycle: SessionLifecycle,
  ) {
    if (changingFiles.has(`${command.organizationId}/${command.agentId}`))
      throw new HarnessError("session-closing", "Skill files are being updated.");
    const configuration = configurations.get(command.organizationId);
    if (!configuration)
      throw new HarnessError(
        "organization-not-configured",
        "Configure this organization before starting native agents.",
      );
    const agent = configuration.agents.find((entry) => entry.id === command.agentId);
    if (!agent)
      throw new HarnessError("agent-not-found", "Agent is not configured in this organization.");
    if (!agent.enabled) throw new HarnessError("agent-disabled", "This agent is disabled.");
    if (installs.running(agent.harness))
      throw new HarnessError(
        "harness-installing",
        "The harness CLI is being installed or updated.",
      );
    const keeper = command.folder !== "main" && "keeper" in command.folder;
    let folder: string;
    if (command.folder === "main")
      folder = await agentDirectory(accountDirectory, command.organizationId, agent.id);
    else folder = await keeperDirectory(accountDirectory, command.organizationId, agent.id);
    const definition: HarnessDefinition = harnessDefinitions[agent.harness];
    const workspace = command.workspace
      ? await workspaceDirectory(accountDirectory, command.workspace)
      : undefined;
    await writeAgentFiles(
      folder,
      keeper ? { ...agent, instructions: "", managedSkills: [] } : agent,
      {
        replaceInstructions: true,
        resetInstructions: keeper,
      },
    );
    const prefix =
      workspace && !definition.managedEnvironment
        ? `${command.prefix}\n${agent.instructions}`
        : command.prefix;
    const tools = agent.tools?.[folderKind(command.folder)];
    const lease =
      mcp && tools
        ? mcp.issue({
            organizationId: command.organizationId,
            agentId: agent.id,
            sessionId: command.sessionId,
            tools,
            folder,
          })
        : undefined;
    lifecycle.lease = lease;
    lifecycle.routes = [];
    const holder: SessionHolder = {};
    const scope = { sessionId: command.sessionId, organizationId: command.organizationId };
    try {
      const mcpServers = await resolveMcpServers(command, lifecycle.routes, (body) =>
        emit(scope, body),
      );
      if (lifecycle.state === "closing") release(lifecycle);
      const context: AdapterContext = {
        authChanged: () => {
          if (!disposed && lifecycle.state !== "closing") options.onAuthChange?.(agent.harness);
        },
        model: keeper ? (agent.memoryModel ?? agent.model) : agent.model,
        directory: workspace ?? folder,
        managedDirectory: workspace && folder,
        lease,
        hostTools,
        mcpServers,
        emit: (body: HarnessEventBody, eventScope: EventScope = "turn") =>
          emit(scope, body, eventScope === "turn" ? holder.live?.turn : undefined),
      };
      let adapter: NativeAdapter;
      let resumed = Boolean(command.nativeSessionId);
      try {
        adapter = await connectNative(agent.harness, context, prefix, command.nativeSessionId);
      } catch (error) {
        if (!command.nativeSessionId) throw error;
        if (command.requireResume)
          throw new HarnessError("resume-failed", "The native session could not be resumed.", {
            cause: error,
          });
        adapter = await connectNative(agent.harness, context, prefix);
        resumed = false;
      }
      const ref: HarnessSessionRef = {
        id: command.sessionId,
        organizationId: command.organizationId,
        agentId: agent.id,
        harness: agent.harness,
        nativeSessionId: adapter.nativeSessionId,
        folder: command.folder,
        capabilities: { ...adapter.capabilities },
        resumed,
      };
      const live: LiveSession = Object.assign(lifecycle, {
        ref,
        agent,
        adapter,
        epoch: command.epoch,
        mcpServers: JSON.stringify(command.mcpServers),
        workspace: command.workspace,
        lease,
        idleSince: clock.now(),
        folder,
        prefixFile: prefixFilePath(prefix),
      });
      holder.live = live;
      sessions.set(ref.id, live);
      void adapter.closed?.then(() => closeSession(live, "native_exited")).catch(() => {});
      if (live.state === "closing" || disposed) {
        await closeSession(live, "closed");
        throw new HarnessError(
          disposed ? "disposed" : "not-connected",
          "The session closed while opening.",
        );
      }
      transitionSession(live, "connected");
      return structuredClone(ref);
    } catch (error) {
      release(lifecycle);
      throw error;
    }
  }

  function startTurn(live: LiveSession, command: Extract<HarnessCommand, { type: "turn" }>) {
    if (changingFiles.has(`${live.ref.organizationId}/${live.ref.agentId}`))
      throw new HarnessError("session-closing", "Skill files are being updated.");
    if (live.turn) throw new HarnessError("turn-active", "A turn is already running.");
    if (!nativeSessionMachine.canFire(live.state, "startTurn"))
      throw new HarnessError("not-connected", "The session is closing.");
    if (!command.input.text.trim()) throw new HarnessError("empty-input", "Turn input is empty.");
    const bound = provider && { turnId: command.turnId, binding: bindTurn(provider, command) };
    const settled = Promise.withResolvers<void>();
    const forced = Promise.withResolvers<TurnResult>();
    const turn: LiveTurn = {
      turnId: command.turnId,
      generation: command.generation,
      settled: settled.promise,
      force: forced.resolve,
    };
    transitionSession(live, "startTurn");
    live.turn = turn;
    if (bound) live.lease?.bind(bound);
    const scope = { sessionId: live.ref.id, organizationId: live.ref.organizationId };
    emit(scope, { type: "turn.started" }, turn);
    const native = Promise.resolve()
      .then(() => live.adapter.turn(command.input, { mode: command.mode }))
      .catch(() => failedTurn);
    void Promise.race([native, forced.promise]).then((result) => {
      turn.cancelInterrupt?.();
      emit(scope, { type: "turn.completed", result }, turn);
      if (live.turn === turn) {
        live.lease?.unbind();
        live.turn = undefined;
        live.idleSince = clock.now();
        if (live.state === "running") transitionSession(live, "finishTurn");
      }
      settled.resolve();
      if (live.state === "draining") void closeSession(live, live.reason!).catch(() => {});
    });
  }

  function armInterrupt(live: LiveSession, turn: LiveTurn) {
    if (turn.cancelInterrupt) return;
    turn.cancelInterrupt = clock.later(() => {
      if (live.turn !== turn) return;
      turn.force({
        status: "interrupted",
        error: "The harness did not confirm the interrupt.",
      });
      void closeWhenIdle(live, "closed")?.catch(() => {});
    }, graceMs);
  }

  function closeWhenIdle(live: LiveSession, reason: CloseReason) {
    live.reason ??= reason;
    if (nativeSessionMachine.canFire(live.state, "drain")) transitionSession(live, "drain");
    return live.turn ? undefined : closeSession(live, live.reason);
  }

  function session(command: { organizationId: string; sessionId: string }) {
    const live = sessions.get(command.sessionId);
    if (!live || live.ref.organizationId !== command.organizationId || live.state === "closing")
      throw new HarnessError("not-connected", "Open the session first.");
    live.idleSince = clock.now();
    return live;
  }

  async function openSession(
    command: Extract<HarnessCommand, { type: "open" }>,
  ): Promise<HarnessSessionRef> {
    for (;;) {
      assertOpen();
      const pending = opening.get(command.sessionId);
      if (pending) {
        await pending.promise;
        assertOpen();
      }
      const existing = sessions.get(command.sessionId);
      if (!existing) break;
      if (
        existing.ref.organizationId !== command.organizationId ||
        existing.ref.agentId !== command.agentId ||
        JSON.stringify(existing.ref.folder) !== JSON.stringify(command.folder)
      )
        throw new HarnessError("session-conflict", "Session belongs to another agent folder.");
      const stale =
        existing.epoch !== command.epoch ||
        existing.mcpServers !== JSON.stringify(command.mcpServers) ||
        existing.workspace !== command.workspace ||
        (command.nativeSessionId !== undefined &&
          command.nativeSessionId !== existing.ref.nativeSessionId);
      if (!stale && (existing.state === "idle" || existing.state === "running")) {
        existing.idleSince = clock.now();
        return structuredClone(existing.ref);
      }
      if (!stale && existing.state === "draining")
        throw new HarnessError("session-closing", "The session closes after its live turn.");
      await closeSession(existing, existing.reason ?? "closed");
    }
    const lifecycle: SessionLifecycle = { state: "opening" };
    const started = open(command, lifecycle)
      .catch((error) => {
        if (nativeSessionMachine.canFire(lifecycle.state, "openFailed"))
          transitionSession(lifecycle, "openFailed");
        throw error;
      })
      .finally(() => opening.delete(command.sessionId));
    opening.set(command.sessionId, {
      agentId: command.agentId,
      lifecycle,
      organizationId: command.organizationId,
      promise: started,
    });
    return started;
  }

  async function run(command: HarnessCommand): Promise<HarnessCommandResult> {
    switch (command.type) {
      case "open":
        return openSession(command);
      case "turn":
        startTurn(session(command), command);
        return;
      case "steer": {
        const live = session(command);
        if (live.turn?.turnId !== command.turnId)
          throw new HarnessError("turn-not-live", "That turn is not running.");
        if (!live.adapter.capabilities.steer || !live.adapter.steer)
          throw new HarnessError("steer-unsupported", "This harness cannot steer a live turn.");
        await live.adapter.steer({ inputId: command.inputId, text: command.text });
        return;
      }
      case "interrupt": {
        const live = sessions.get(command.sessionId);
        const turn = live?.turn;
        if (!live || live.ref.organizationId !== command.organizationId || !turn)
          throw new HarnessError("no-live-turn", "No turn is running in this session.");
        if (live.state === "closing" || turn.turnId !== command.turnId)
          throw new HarnessError("no-live-turn", "That turn is not running.");
        armInterrupt(live, turn);
        return live.adapter.interrupt();
      }
      case "respond":
        await session(command).adapter.respond(command.requestId, command.response);
        return;
      case "compact": {
        const live = session(command);
        if (!live.adapter.capabilities.compact || !live.adapter.compact)
          throw new HarnessError("compact-unsupported", "This harness cannot compact.");
        if (live.turn) throw new HarnessError("turn-active", "Compact between turns.");
        await live.adapter.compact();
        return;
      }
      case "close": {
        const pending = opening.get(command.sessionId);
        if (pending?.organizationId === command.organizationId) {
          cancelOpening(pending.lifecycle);
          await waitForOpeningClose(pending);
        }
        const live = sessions.get(command.sessionId);
        if (live && live.ref.organizationId === command.organizationId)
          await closeSession(live, "closed");
        return;
      }
    }
  }

  function cancelOpening(lifecycle: SessionLifecycle) {
    if (nativeSessionMachine.canFire(lifecycle.state, "close"))
      transitionSession(lifecycle, "close");
    lifecycle.reason ??= "closed";
    release(lifecycle);
  }

  async function waitForOpeningClose(pending: OpeningSession) {
    const timeout = Promise.withResolvers<never>();
    const cancel = clock.later(() => {
      timeout.reject(
        new HarnessError(
          "request-timeout",
          "The native session did not finish opening and closing in time.",
        ),
      );
    }, nativeCloseWaitMs);
    const cleanup = async () => {
      await pending.promise.catch(() => {});
      await pending.lifecycle.closed;
    };
    try {
      await Promise.race([cleanup(), timeout.promise]);
    } finally {
      cancel();
    }
  }

  const reapEveryMs = Math.min(30_000, Math.max(10, Math.floor(keepAliveMs / 6)));
  let stopReaper = () => {};
  function reap() {
    const now = clock.now();
    for (const live of sessions.values())
      if (!live.turn && now - live.idleSince >= keepAliveMs)
        void closeSession(live, "idle").catch(() => {});
    stopReaper = clock.later(reap, reapEveryMs);
  }
  stopReaper = clock.later(reap, reapEveryMs);
  const startupPrune = agentFolders(accountDirectory)
    .then(async (folders) => {
      for (const folder of folders) await prunePrefixes(folder);
    })
    .catch(() => {});

  return {
    async listModels(scope) {
      assertOpen();
      return discoverModels(
        scope.harness,
        scope.agentId ? await directory({ ...scope, agentId: scope.agentId }) : accountDirectory,
        modelDiscovery.signal,
        options.log,
      );
    },
    async configure(input) {
      assertOpen();
      const configuration: HarnessConfiguration = harnessConfigurationSchema.parse(input);
      for (const live of sessions.values()) {
        if (live.ref.organizationId !== configuration.organizationId) continue;
        const next = configuration.agents.find(
          (agent) => agent.id === live.ref.agentId && agent.enabled,
        );
        if (
          next &&
          sessionDefinition(next, live.ref.folder) ===
            sessionDefinition(live.agent, live.ref.folder)
        )
          continue;
        await closeWhenIdle(live, "configuration");
      }
      await materialize(accountDirectory, configuration);
      configurations.set(configuration.organizationId, configuration);
    },
    async scanConfiguration(scope) {
      const root = await directory(scope);
      return {
        ...scope,
        skills: await scanNativeSkills(root, scope.harness),
      };
    },
    async scanSkillPackages(scope) {
      return skillPackages.scanSkillPackages(await packageDirectory(scope));
    },
    async previewSkillSource(input) {
      return skillPackages.previewSkillSource(await packageDirectory(input), input.source);
    },
    async installSkillPackage(input) {
      const reserved = configurations
        .get(input.organizationId)
        ?.agents.find((agent) => agent.id === input.agentId)
        ?.managedSkills.some((skill) => skill.id === input.name);
      if (reserved)
        throw new HarnessError("invalid-skill", "This name is reserved for a managed skill.");
      return changeFiles(input, (root) =>
        skillPackages.installSkillPackage(root, input.harness, input.source, input.name),
      );
    },
    async removeSkillPackage(input) {
      return changeFiles(input, (root) =>
        skillPackages.removeSkillPackage(root, input.harness, input.name),
      );
    },
    async updateSkillPackages(input) {
      const state = await skillPackages.scanSkillPackages(await packageDirectory(input));
      if (!state.skills.length || (input.scheduled && !skillUpdateDue(state.updates, clock.now())))
        return;
      return changeFiles(input, (root) =>
        skillPackages.updateSkillPackages(root, input.harness, input.scheduled, clock.now()),
      );
    },
    async setSkillUpdateFrequency(input) {
      return skillPackages.setSkillUpdateFrequency(await packageDirectory(input), input.frequency);
    },
    async saveSkill(input) {
      const root = await directory(input);
      if (
        (await skillPackages.scanSkillPackages(root)).skills.some(
          (skill) => skill.name === input.skill.id,
        )
      )
        throw new HarnessError(
          "invalid-skill",
          "Catalog skills cannot be edited. Create a custom skill instead.",
        );
      await saveNativeSkill(root, input.harness, input.skill);
    },
    async deleteSkill(input) {
      const root = await directory(input);
      if (
        (await skillPackages.scanSkillPackages(root)).skills.some(
          (skill) => skill.name === input.id,
        )
      )
        throw new HarnessError("invalid-skill", "Remove catalog skills through the catalog.");
      await deleteNativeSkill(root, input.harness, input.id);
    },
    async resetDefaults(scope) {
      const root = await directory(scope);
      const agent = configurations
        .get(scope.organizationId)
        ?.agents.find((entry) => entry.id === scope.agentId && entry.harness === scope.harness);
      if (!agent)
        throw new HarnessError("agent-not-found", "Agent is not configured for this harness.");
      await writeAgentFiles(root, agent, { replaceInstructions: true });
    },
    async inspect() {
      assertOpen();
      // The user may have installed or changed a CLI since the last check.
      resetSearchPath();
      return Promise.all(
        harnessKinds.map((harness) =>
          inspectHarness(harness, {
            detect: (kind) =>
              inspectAgent(kind).catch(() => ({
                harness: kind,
                code: "broken" as const,
                reason: "Detection failed.",
              })),
            latest: (kind) => updateChecks.latest(kind),
            isBusy: harnessBusy,
            environment: async () => ({
              platform: process.platform,
              env: process.env,
              path: await searchPath(),
            }),
          }),
        ),
      );
    },
    async closeOrganization(organizationId) {
      assertOpen();
      const pending = [...opening.values()].filter(
        (entry) => entry.organizationId === organizationId,
      );
      for (const entry of pending) cancelOpening(entry.lifecycle);
      const closing = [...sessions.values()].filter(
        (live) =>
          live.ref.organizationId === organizationId &&
          !pending.some((entry) => entry.lifecycle === live),
      );
      const results = await Promise.allSettled([
        ...pending.map(waitForOpeningClose),
        ...closing.map(async (live) => {
          const idle = closeWhenIdle(live, "closed");
          if (idle) return idle;
          let cancel = () => {};
          const waited = new Promise<void>((resolve) => {
            cancel = clock.later(resolve, nativeCloseWaitMs);
          });
          await Promise.race([live.adapter.interrupt().catch(() => {}), waited]);
          cancel();
          await closeSession(live, "closed");
        }),
      ]);
      const failure = results.find((entry) => entry.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    },
    async signIn(input) {
      assertOpen();
      if (!harnessKinds.includes(input.harness))
        throw new HarnessError("invalid-harness", "Unknown harness.");
      return signIns.start(input);
    },
    async readSignIn(input) {
      assertOpen();
      return signIns.read(input);
    },
    async sendSignInInput(input) {
      assertOpen();
      signIns.write(input);
    },
    async cancelSignIn(input) {
      assertOpen();
      await signIns.cancel(input);
    },
    async signOut(input) {
      assertOpen();
      if (!harnessKinds.includes(input.harness))
        throw new HarnessError("invalid-harness", "Unknown harness.");
      await signIns.signOut(input);
    },
    async installHarness(input) {
      assertOpen();
      if (!harnessKinds.includes(input.harness))
        throw new HarnessError("invalid-harness", "Unknown harness.");
      return installs.start(input);
    },
    async readInstall(input) {
      assertOpen();
      return installs.read(input);
    },
    async cancelInstall(input) {
      assertOpen();
      await installs.cancel(input);
    },
    async execute<C extends HarnessCommand>(command: C): Promise<HarnessCommandResult<C>> {
      assertOpen();
      // SAFETY: run() returns the result type of the command variant it was called with.
      return (await run(command)) as HarnessCommandResult<C>;
    },
    subscribe(listener) {
      assertOpen();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async dispose() {
      if (disposal) return disposal;
      disposed = true;
      stopReaper();
      modelDiscovery.abort();
      void signIns.dispose();
      void installs.dispose();
      disposal = (async () => {
        const pending = [...opening.values()];
        for (const entry of pending) cancelOpening(entry.lifecycle);
        const results = await Promise.allSettled([
          ...pending.map(waitForOpeningClose),
          ...[...sessions.values()].flatMap((live) =>
            pending.some((entry) => entry.lifecycle === live) ? [] : [closeSession(live, "closed")],
          ),
        ]);
        sessions.clear();
        listeners.clear();
        await startupPrune;
        await mcp?.close();
        await (await proxy?.catch(() => undefined))?.close();
        const failure = results.find((entry) => entry.status === "rejected");
        if (failure?.status === "rejected") throw failure.reason;
      })();
      return disposal;
    },
  };
}

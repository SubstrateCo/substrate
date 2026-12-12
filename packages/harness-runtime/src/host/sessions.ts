import type {
  HarnessAgent,
  HarnessCommand,
  HarnessCommandResult,
  HarnessConfiguration,
  HarnessKind,
  HarnessLocalScope,
  HarnessSessionRef,
} from "@substrate/contracts/harness-runtime";

import { diagnosticError } from "../acp/connection/diagnostics.ts";
import type { HostTools } from "../adapters/tool-label.ts";
import { agentFolders, prunePrefixFiles } from "../agent-folder/prefix-files.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { createStartupMcp } from "../mcp/mcp.ts";
import { createSessionServers } from "../mcp/session-servers.ts";
import { connectHarness } from "../registry.ts";
import { hostDelay, NativeLifecycleError, runLifecycle } from "./lifecycle.ts";
import { folderKind, openNativeSession, releaseSessionResources } from "./open-session.ts";
import { nativeSessionMachine, transitionSession } from "./session-machine.ts";
import { createTurnController } from "./turns.ts";
import type {
  CloseReason,
  ConnectNative,
  EmitHostEvent,
  HarnessHostOptions,
  HostClock,
  LiveSession,
  OpeningSession,
  SessionLifecycle,
} from "./types.ts";
import { Deferred, Effect, Exit, Scope } from "effect";

interface SessionControllerOptions<Binding> extends Pick<
  HarnessHostOptions<Binding>,
  | "accountDirectory"
  | "tools"
  | "credentials"
  | "connect"
  | "log"
  | "onAuthChange"
  | "keepAliveMs"
  | "interruptGraceMs"
> {
  clock: HostClock;
  configurations: ReadonlyMap<string, HarnessConfiguration>;
  emit: EmitHostEvent;
  installing(harness: HarnessKind): boolean;
}

const { nativeCloseWaitMs, minReapIntervalMs, maxReapIntervalMs, reapChecksPerKeepAlive } =
  runtimeLimits.host;

/** One failure keeps its identity; several failures are reported together. */
function throwAllFailed(results: PromiseSettledResult<unknown>[], message: string): void {
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failures.length === 1) throw failures[0].reason;
  if (failures.length > 1)
    throw new AggregateError(
      failures.map((failure) => failure.reason),
      message,
    );
}

function sessionDefinition(agent: HarnessAgent, folder: HarnessSessionRef["folder"]) {
  const { managedSkills: _skills, tools, ...rest } = agent;
  return JSON.stringify({ ...rest, tools: tools?.[folderKind(folder)] ?? null });
}

/** Owns open/opening sessions, admission, file-change exclusion, and terminal cleanup. */
export async function createHostSessions<Binding>(options: SessionControllerOptions<Binding>) {
  const { accountDirectory, configurations, clock, emit } = options;
  const keepAliveMs = options.keepAliveMs ?? runtimeLimits.host.sessionKeepAliveMs;
  const mcp = options.tools
    ? await createStartupMcp(options.tools, { log: options.log })
    : undefined;
  const servers = createSessionServers(options.credentials);
  const hostTools: HostTools | undefined = options.tools && {
    server: options.tools.server.name,
    title: (tool) => options.tools?.describe(tool)?.title,
  };
  const connect: ConnectNative =
    options.connect ??
    ((harness, context, prefix, resumeId) =>
      connectHarness(harness, context, prefix, resumeId, options.log));
  const sessions = new Map<string, LiveSession>();
  const opening = new Map<string, OpeningSession>();
  const changingFiles = new Set<string>();
  let disposed = false;
  let disposal: Promise<void> | undefined;
  const turns = createTurnController({
    clock,
    provider: options.tools,
    interruptGraceMs: options.interruptGraceMs,
    emit,
    onDrained: (live) => closeSession(live, live.reason!),
  });

  function assertOpen() {
    if (disposed) throw new HarnessError("disposed", "Harness host is disposed.");
  }

  async function prunePrefixes(folder: string) {
    const used = new Set<string>();
    for (const live of sessions.values()) if (live.folder === folder) used.add(live.prefixFile);
    await prunePrefixFiles(folder, used, clock.now()).catch(() => 0);
  }

  /** Registered in the session scope at open, so closing the scope always runs it. */
  function registerCloseFinalizer(live: LiveSession) {
    Effect.runSync(
      Effect.addFinalizer(() =>
        Effect.gen(function* () {
          const turn = live.turn;
          turn?.force({ status: "failed", error: "The native session closed." });
          if (turn) yield* Deferred.await(turn.settled);
          transitionSession(live, "disconnected");
          sessions.delete(live.ref.id);
          void prunePrefixes(live.folder);
          emit(
            { sessionId: live.ref.id, organizationId: live.ref.organizationId },
            { type: "session.closed", reason: live.reason! },
          );
          live.log("harness.session.closed", { level: "info", reason: live.reason! });
        }),
      ).pipe(Effect.provideService(Scope.Scope, live.scope)),
    );
  }

  async function closeSession(live: LiveSession, reason: CloseReason) {
    if (live.closed) return live.closed;
    if (sessions.get(live.ref.id) !== live) return;
    if (live.state !== "closing") transitionSession(live, "close");
    live.reason ??= reason;
    live.closed = (async () => {
      live.log("harness.session.closing", { level: "info", reason: live.reason! });
      releaseSessionResources(live);
      try {
        await runLifecycle(
          Effect.tryPromise({
            try: () => live.adapter.disconnect(),
            catch: (cause) => new NativeLifecycleError({ cause }),
          }).pipe(
            Effect.raceFirst(
              hostDelay(clock, runtimeLimits.host.disconnectTimeoutMs).pipe(
                Effect.andThen(
                  Effect.fail(
                    new HarnessError(
                      "request-timeout",
                      "The native session did not disconnect in time.",
                    ),
                  ),
                ),
              ),
            ),
            Effect.tapError((error) =>
              Effect.sync(() =>
                live.log("harness.session.close-failed", {
                  level: "error",
                  ...diagnosticError(error instanceof NativeLifecycleError ? error.cause : error),
                }),
              ),
            ),
          ),
        );
      } finally {
        // The scope finalizer ends the turn and emits session.closed, also when disconnect failed.
        await Effect.runPromise(Scope.close(live.scope, Exit.void));
      }
    })();
    return live.closed;
  }

  function closeWhenIdle(live: LiveSession, reason: CloseReason) {
    live.reason ??= reason;
    if (nativeSessionMachine.canFire(live.state, "drain")) transitionSession(live, "drain");
    return live.turn ? undefined : closeSession(live, live.reason);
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
    if (options.installing(agent.harness))
      throw new HarnessError(
        "harness-installing",
        "The harness CLI is being installed or updated.",
      );
    const live = await openNativeSession(command, agent, lifecycle, {
      accountDirectory,
      clock,
      connect,
      issueLease: mcp && ((input) => mcp.issue(input)),
      hostTools,
      servers,
      emit,
      log: options.log,
      authChanged: (harness) => options.onAuthChange?.(harness),
      isDisposed: () => disposed,
    });
    try {
      sessions.set(live.ref.id, live);
      registerCloseFinalizer(live);
      void live.adapter.closed?.then(() => closeSession(live, "native_exited")).catch(() => {});
      const current = configurations
        .get(command.organizationId)
        ?.agents.find((entry) => entry.id === agent.id && entry.enabled);
      const changed =
        !current ||
        sessionDefinition(current, command.folder) !== sessionDefinition(agent, command.folder);
      if (live.state === "closing" || disposed || changed) {
        await closeSession(live, changed ? "configuration" : "closed");
        throw new HarnessError(
          disposed ? "disposed" : "not-connected",
          "The session closed while opening.",
        );
      }
      transitionSession(live, "connected");
      live.log("harness.session.opened", {
        level: "info",
        nativeSessionId: live.ref.nativeSessionId,
        resumed: live.ref.resumed,
      });
      return structuredClone(live.ref);
    } catch (error) {
      live.log("harness.session.open-failed", { level: "error", ...diagnosticError(error) });
      releaseSessionResources(lifecycle);
      throw error;
    }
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
        continue;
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
        command.isolation !== undefined ||
        existing.adapter.isolation !== undefined ||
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
    const lifecycle: SessionLifecycle = { state: "opening", scope: Scope.makeUnsafe() };
    const started = open(command, lifecycle)
      .catch((error) => {
        if (nativeSessionMachine.canFire(lifecycle.state, "openFailed"))
          transitionSession(lifecycle, "openFailed");
        void Effect.runPromise(Scope.close(lifecycle.scope, Exit.void)).catch(() => {});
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

  function cancelOpening(lifecycle: SessionLifecycle) {
    if (nativeSessionMachine.canFire(lifecycle.state, "close"))
      transitionSession(lifecycle, "close");
    lifecycle.reason ??= "closed";
    releaseSessionResources(lifecycle);
  }

  async function waitForOpeningClose(pending: OpeningSession) {
    await runLifecycle(
      Effect.tryPromise({
        try: async () => {
          await pending.promise.catch(() => {});
          await pending.lifecycle.closed;
        },
        catch: (cause) => new NativeLifecycleError({ cause }),
      }).pipe(
        Effect.raceFirst(
          hostDelay(clock, nativeCloseWaitMs).pipe(
            Effect.andThen(
              Effect.fail(
                new HarnessError(
                  "request-timeout",
                  "The native session did not finish opening and closing in time.",
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  const reapEveryMs = Math.min(
    maxReapIntervalMs,
    Math.max(minReapIntervalMs, Math.floor(keepAliveMs / reapChecksPerKeepAlive)),
  );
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
    harnessBusy(harness: HarnessKind) {
      for (const live of sessions.values()) if (live.agent.harness === harness) return true;
      for (const entry of opening.values()) {
        const agent = configurations
          .get(entry.organizationId)
          ?.agents.find((candidate) => candidate.id === entry.agentId);
        if (!agent || agent.harness === harness) return true;
      }
      return false;
    },
    async changeFiles<T>(
      scope: HarnessLocalScope,
      directory: () => Promise<string>,
      action: (root: string) => Promise<T>,
    ) {
      assertOpen();
      const key = `${scope.organizationId}/${scope.agentId}`;
      if (changingFiles.has(key))
        throw new HarnessError("session-closing", "Skill files are busy.");
      changingFiles.add(key);
      try {
        const root = await directory();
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
    },
    async configure(configuration: HarnessConfiguration) {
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
    },
    async execute(command: HarnessCommand): Promise<HarnessCommandResult> {
      assertOpen();
      switch (command.type) {
        case "open":
          return openSession(command);
        case "turn": {
          const live = session(command);
          if (
            command.isolation !== live.adapter.isolation ||
            (command.mode === "unattended" && !command.isolation)
          )
            throw new HarnessError(
              "unsupported-capability",
              "The native session has the wrong isolation profile.",
            );
          if (changingFiles.has(`${command.organizationId}/${live.ref.agentId}`))
            throw new HarnessError("session-closing", "Skill files are being updated.");
          turns.start(live, command);
          return;
        }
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
          return turns.interrupt(live, turn);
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
    },
    async closeOrganization(organizationId: string) {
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
          await Effect.runPromise(
            Effect.tryPromise({
              try: () => live.adapter.interrupt(),
              catch: (cause) => new NativeLifecycleError({ cause }),
            }).pipe(
              Effect.catch(() => Effect.void),
              Effect.raceFirst(hostDelay(clock, nativeCloseWaitMs)),
            ),
          );
          await closeSession(live, "closed");
        }),
      ]);
      throwAllFailed(results, "Harness sessions failed to close.");
    },
    dispose() {
      if (disposal) return disposal;
      disposed = true;
      stopReaper();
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
        await startupPrune;
        const cleanup = await Promise.allSettled([mcp?.close(), servers.close()]);
        throwAllFailed([...results, ...cleanup], "Harness host disposal failed.");
      })();
      return disposal;
    },
  };
}

export type HostSessions = Awaited<ReturnType<typeof createHostSessions>>;

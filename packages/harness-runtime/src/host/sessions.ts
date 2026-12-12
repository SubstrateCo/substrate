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
import { closeFailures, nativeCall, NativeLifecycleError, runLifecycle } from "../native.ts";
import { connectHarness } from "../registry.ts";
import { hostDelay } from "./lifecycle.ts";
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
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect";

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
function throwAllFailed(failures: NativeLifecycleError[], message: string): void {
  if (failures.length === 1) throw failures[0].cause;
  if (failures.length > 1)
    throw new AggregateError(
      failures.map((failure) => failure.cause),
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
    live.closed = runLifecycle(
      Effect.gen(function* () {
        live.log("harness.session.closing", { level: "info", reason: live.reason! });
        releaseSessionResources(live);
        yield* nativeCall(() => live.adapter.disconnect()).pipe(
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
        );
      }).pipe(
        // The scope finalizer ends the turn and emits session.closed, also when disconnect failed.
        Effect.ensuring(Scope.close(live.scope, Exit.void)),
      ),
    );
    return live.closed;
  }

  function closeWhenIdle(live: LiveSession, reason: CloseReason) {
    live.reason ??= reason;
    if (nativeSessionMachine.canFire(live.state, "drain")) transitionSession(live, "drain");
    return live.turn ? undefined : closeSession(live, live.reason);
  }

  const open = Effect.fn("harness.open")(function* (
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
    const live = yield* openNativeSession(command, agent, lifecycle, {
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
    return yield* Effect.gen(function* () {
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
        yield* nativeCall(() => closeSession(live, changed ? "configuration" : "closed"));
        return yield* Effect.fail(
          new HarnessError(
            disposed ? "disposed" : "not-connected",
            "The session closed while opening.",
          ),
        );
      }
      transitionSession(live, "connected");
      live.log("harness.session.opened", {
        level: "info",
        nativeSessionId: live.ref.nativeSessionId,
        resumed: live.ref.resumed,
      });
      return structuredClone(live.ref);
    }).pipe(
      Effect.onError((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          live.log("harness.session.open-failed", { level: "error", ...diagnosticError(error) });
          releaseSessionResources(lifecycle);
        }),
      ),
    );
  });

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
    const started = runLifecycle(
      open(command, lifecycle).pipe(
        Effect.onError(() =>
          Effect.gen(function* () {
            if (nativeSessionMachine.canFire(lifecycle.state, "openFailed"))
              transitionSession(lifecycle, "openFailed");
            yield* Scope.close(lifecycle.scope, Exit.void);
          }),
        ),
      ),
    ).finally(() => opening.delete(command.sessionId));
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
      Effect.gen(function* () {
        yield* nativeCall(() => pending.promise).pipe(Effect.ignore);
        const closing = pending.lifecycle.closed;
        if (closing) yield* nativeCall(() => closing);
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
  const reaper = Effect.runFork(
    Effect.gen(function* () {
      while (!disposed) {
        yield* hostDelay(clock, reapEveryMs);
        const now = clock.now();
        const idle = [...sessions.values()].filter(
          (live) => !live.turn && now - live.idleSince >= keepAliveMs,
        );
        if (idle.length) yield* closeFailures(idle.map((live) => () => closeSession(live, "idle")));
      }
    }),
  );
  const startupPrune = Effect.runFork(
    nativeCall(() => agentFolders(accountDirectory)).pipe(
      Effect.flatMap((folders) =>
        Effect.forEach(folders, (folder) => nativeCall(() => prunePrefixes(folder)), {
          discard: true,
        }),
      ),
      Effect.ignore,
    ),
  );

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
    changeFiles: Effect.fn("harness.changeFiles")(function* (
      scope: HarnessLocalScope,
      directory: Effect.Effect<string, NativeLifecycleError | HarnessError>,
      action: (root: string) => Effect.Effect<void, NativeLifecycleError | HarnessError>,
    ) {
      assertOpen();
      const key = `${scope.organizationId}/${scope.agentId}`;
      if (changingFiles.has(key))
        throw new HarnessError("session-closing", "Skill files are busy.");
      yield* Effect.acquireRelease(
        Effect.sync(() => changingFiles.add(key)),
        () => Effect.sync(() => changingFiles.delete(key)),
      );
      const root = yield* directory;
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
      const failures = yield* closeFailures(
        live.map((session) => () => closeSession(session, "configuration")),
      );
      if (failures.length) return yield* failures[0];
      yield* action(root);
    }, Effect.scoped),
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
      const results = await Effect.runPromise(
        closeFailures([
          ...pending.map((entry) => () => waitForOpeningClose(entry)),
          ...closing.map((live) => async () => {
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
        ]),
      );
      throwAllFailed(results, "Harness sessions failed to close.");
    },
    dispose() {
      if (disposal) return disposal;
      disposed = true;
      reaper.interruptUnsafe();
      disposal = Effect.runPromise(
        Effect.gen(function* () {
          const pending = [...opening.values()];
          for (const entry of pending) cancelOpening(entry.lifecycle);
          const results = yield* closeFailures([
            ...pending.map((entry) => () => waitForOpeningClose(entry)),
            ...[...sessions.values()].flatMap((live) =>
              pending.some((entry) => entry.lifecycle === live)
                ? []
                : [() => closeSession(live, "closed")],
            ),
          ]);
          sessions.clear();
          yield* Fiber.await(startupPrune);
          const cleanup = yield* closeFailures([
            ...(mcp ? [() => mcp.close()] : []),
            () => servers.close(),
          ]);
          throwAllFailed([...results, ...cleanup], "Harness host disposal failed.");
        }),
      );
      return disposal;
    },
  };
}

export type HostSessions = Awaited<ReturnType<typeof createHostSessions>>;

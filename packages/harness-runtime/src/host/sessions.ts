import type {
  HarnessAgent,
  HarnessCommand,
  HarnessCommandResult,
  HarnessConfiguration,
  HarnessKind,
  HarnessLocalScope,
  HarnessSessionRef,
} from "@substrate/contracts/harness-runtime";
import {
  harnessCancellationTargetSchema,
  harnessSessionInspectionSchema,
} from "@substrate/contracts/harness-runtime";

import { diagnosticError } from "../acp/connection/diagnostics.ts";
import type { HostTools } from "../adapters/tool-label.ts";
import type { SessionAdapter } from "../adapters/types.ts";
import { agentFolders, prunePrefixFiles } from "../agent-folder/prefix-files.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { createStartupMcp } from "../mcp/mcp.ts";
import { createSessionServers } from "../mcp/session-servers.ts";
import {
  closeFailures,
  type Lifecycle,
  nativeCall,
  NativeLifecycleError,
  unwrapNativeError,
} from "../native.ts";
import { connectHarness } from "../registry.ts";
import { hostDelay } from "./lifecycle.ts";
import { folderKind, openNativeSession } from "./open-session.ts";
import { nativeSessionMachine, transitionSession } from "./session-machine.ts";
import { createTurnController } from "./turns.ts";
import type {
  CloseReason,
  ConnectNative,
  EmitHostEvent,
  HarnessHostOptions,
  HostClock,
  LiveSession,
  LiveTurn,
  OpeningSession,
  RuntimeHarnessHost,
  SessionLifecycle,
} from "./types.ts";
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect";
import { isDeepStrictEqual } from "node:util";

function matchesTurn(
  turn: LiveTurn | undefined,
  command: Extract<HarnessCommand, { type: "steer" | "interrupt" | "cancel-work" }>,
) {
  return (
    turn?.turnId === command.turnId &&
    (command.generation === undefined || turn.generation === command.generation)
  );
}

interface SessionControllerOptions<Binding> extends Pick<
  HarnessHostOptions<Binding>,
  | "accountDirectory"
  | "tools"
  | "credentials"
  | "connect"
  | "detectionEnvironment"
  | "executionProbe"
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
function closeResult(failures: NativeLifecycleError[], message: string) {
  const [first] = failures;
  if (!first) return Effect.void;
  if (failures.length === 1) return Effect.fail(first);
  const cause = new AggregateError(
    failures.map((failure) => failure.cause),
    message,
  );
  return Effect.fail(new NativeLifecycleError({ cause }));
}

function sessionDefinition(agent: HarnessAgent, folder: HarnessSessionRef["folder"]) {
  const { managedSkills: _skills, tools, ...rest } = agent;
  const settings = Object.entries<(typeof rest)[keyof typeof rest]>(rest);
  return {
    ...Object.fromEntries(settings.filter(([, value]) => value !== undefined)),
    tools: tools?.[folderKind(folder)] ?? null,
  };
}

function configurationChanged(live: LiveSession, configuration?: HarnessConfiguration) {
  const { agentId, folder } = live.ref;
  const next = configuration?.agents.find((agent) => agent.id === agentId && agent.enabled);
  if (!next) return true;
  return !isDeepStrictEqual(sessionDefinition(next, folder), sessionDefinition(live.agent, folder));
}

function injectedConnector(connect: ConnectNative): typeof connectHarness {
  return (harness, context, prefix, resumeId) =>
    nativeCall(() => connect(harness, context, prefix, resumeId)).pipe(
      Effect.map((adapter) => {
        let compactCommands = 0;
        async function compact() {
          compactCommands++;
          try {
            await adapter.compact!();
          } finally {
            compactCommands--;
          }
        }
        return {
          get capabilities() {
            return adapter.capabilities;
          },
          get compacting() {
            return compactCommands > 0 || adapter.compacting;
          },
          nativeSessionId: adapter.nativeSessionId,
          turn: (input, options) => nativeCall(() => adapter.turn(input, options)),
          interrupt: () => nativeCall(() => adapter.interrupt()),
          disconnect: () => nativeCall(() => adapter.disconnect()),
          respond: (id, response) => nativeCall(() => adapter.respond(id, response)),
          steer: adapter.steer && ((input) => nativeCall(() => adapter.steer!(input))),
          compact: adapter.compact && (() => nativeCall(compact)),
          inspect: adapter.inspect && (() => nativeCall(() => adapter.inspect!())),
          cancelWork:
            adapter.cancelWork && ((target) => nativeCall(() => adapter.cancelWork!(target))),
          closed: adapter.closed && nativeCall(() => adapter.closed!),
        } satisfies SessionAdapter;
      }),
    );
}

/** Owns open/opening sessions, admission, file-change exclusion, and terminal cleanup. */
export const createHostSessions = Effect.fn("harness.sessions")(function* <Binding>(
  options: SessionControllerOptions<Binding>,
) {
  const background = yield* Scope.make();
  const { accountDirectory, configurations, clock, emit } = options;
  const keepAliveMs = options.keepAliveMs ?? runtimeLimits.host.sessionKeepAliveMs;
  const mcp = options.tools
    ? yield* createStartupMcp(options.tools, { log: options.log })
    : undefined;
  const servers = createSessionServers(options.credentials);
  const hostTools: HostTools | undefined = options.tools && {
    server: options.tools.server.name,
    title: (tool) => options.tools?.describe(tool)?.title,
    replaySafe: (tool) => options.tools?.replaySafe?.(tool) ?? true,
  };
  const connect: typeof connectHarness = options.connect
    ? injectedConnector(options.connect)
    : (harness, context, prefix, resumeId) =>
        connectHarness(
          harness,
          context,
          prefix,
          resumeId,
          options.log,
          options.detectionEnvironment,
        );
  const sessions = new Map<string, LiveSession>();
  const opening = new Map<string, OpeningSession>();
  const changingFiles = new Set<string>();
  let disposed = false;
  const turns = createTurnController({
    clock,
    provider: options.tools,
    interruptGraceMs: options.interruptGraceMs,
    emit,
    onDrained: (live) =>
      closeSession(live, live.reason!).pipe(Effect.forkIn(background), Effect.asVoid),
  });

  const assertOpen = Effect.fnUntraced(function* () {
    if (disposed)
      return yield* Effect.fail(new HarnessError("disposed", "Harness host is disposed."));
  });

  const prunePrefixes = Effect.fnUntraced(function* (folder: string) {
    const used = new Set<string>();
    for (const live of sessions.values()) if (live.folder === folder) used.add(live.prefixFile);
    yield* prunePrefixFiles(folder, used, clock.now()).pipe(Effect.ignore);
  });

  /** Registered in the session scope at open, so closing the scope always runs it. */
  function registerCloseFinalizer(live: LiveSession) {
    return Effect.addFinalizer(() =>
      Effect.gen(function* () {
        transitionSession(live, "disconnected");
        sessions.delete(live.ref.id);
        yield* prunePrefixes(live.folder).pipe(Effect.forkIn(background));
        emit(
          { sessionId: live.ref.id, organizationId: live.ref.organizationId },
          { type: "session.closed", reason: live.reason! },
        );
        live.log("harness.session.closed", { level: "info", reason: live.reason! });
      }),
    ).pipe(Scope.provide(live.scope));
  }

  function timeoutAfter(milliseconds: number, message: string) {
    return hostDelay(clock, milliseconds).pipe(
      Effect.andThen(Effect.fail(new HarnessError("request-timeout", message))),
    );
  }

  const closeSession = Effect.fn("harness.closeSession")(function* (
    live: LiveSession,
    reason: CloseReason,
  ): Effect.fn.Return<void, NativeLifecycleError | HarnessError> {
    if (live.closed) return yield* live.closed;
    if (sessions.get(live.ref.id) !== live) return;
    if (live.state !== "closing") transitionSession(live, "close");
    live.reason ??= reason;
    live.closed = yield* Effect.cached(
      Effect.gen(function* () {
        live.log("harness.session.closing", { level: "info", reason: live.reason! });
        yield* Scope.close(live.credentials, Exit.void);
        yield* live.adapter.disconnect().pipe(
          Effect.raceFirst(
            timeoutAfter(
              runtimeLimits.host.disconnectTimeoutMs,
              "The native session did not disconnect in time.",
            ),
          ),
          Effect.tapError((error) =>
            Effect.sync(() =>
              live.log("harness.session.close-failed", {
                level: "error",
                ...diagnosticError(unwrapNativeError(error)),
              }),
            ),
          ),
        );
      }).pipe(
        // Publish the terminal event before the scope interrupts its children.
        Effect.ensuring(
          Effect.gen(function* () {
            const turn = live.turn;
            turn?.force({ status: "failed", error: "The native session closed." });
            if (turn) yield* Deferred.await(turn.settled);
            yield* Scope.close(live.scope, Exit.void);
          }),
        ),
      ),
    );
    yield* live.closed;
  });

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
      return yield* Effect.fail(
        new HarnessError("session-closing", "Skill files are being updated."),
      );
    const configuration = configurations.get(command.organizationId);
    if (!configuration)
      return yield* Effect.fail(
        new HarnessError(
          "organization-not-configured",
          "Configure this organization before starting native agents.",
        ),
      );
    const agent = configuration.agents.find((entry) => entry.id === command.agentId);
    if (!agent)
      return yield* Effect.fail(
        new HarnessError("agent-not-found", "Agent is not configured in this organization."),
      );
    if (!agent.enabled)
      return yield* Effect.fail(new HarnessError("agent-disabled", "This agent is disabled."));
    if (options.installing(agent.harness))
      return yield* Effect.fail(
        new HarnessError("harness-installing", "The harness CLI is being installed or updated."),
      );
    const live = yield* openNativeSession(command, agent, lifecycle, {
      accountDirectory,
      clock,
      connect,
      issueLease: mcp && ((input) => mcp.issue(input)),
      hostTools,
      executionProbe: options.executionProbe,
      servers,
      emit,
      log: options.log,
      authChanged: (harness) => options.onAuthChange?.(harness),
      isDisposed: () => disposed,
    });
    return yield* Effect.gen(function* () {
      sessions.set(live.ref.id, live);
      yield* registerCloseFinalizer(live);
      if (live.adapter.closed)
        yield* live.adapter.closed.pipe(
          Effect.andThen(
            closeSession(live, "native_exited").pipe(
              Effect.forkIn(background, { startImmediately: true }),
            ),
          ),
          Effect.forkIn(live.scope, { startImmediately: true }),
        );
      const changed = configurationChanged(live, configurations.get(command.organizationId));
      if (live.state === "closing" || disposed || changed) {
        yield* closeSession(live, changed ? "configuration" : "closed");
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
        }),
      ),
    );
  });

  const session = Effect.fnUntraced(function* (
    command: { organizationId: string; sessionId: string },
    touch = true,
  ) {
    const live = sessions.get(command.sessionId);
    if (!live || live.ref.organizationId !== command.organizationId || live.state === "closing")
      return yield* Effect.fail(new HarnessError("not-connected", "Open the session first."));
    if (touch) live.idleSince = clock.now();
    return live;
  });

  const sessionForTurn = Effect.fnUntraced(function* (
    command: Extract<HarnessCommand, { type: "steer" | "cancel-work" }>,
  ) {
    const live = yield* session(command);
    if (!matchesTurn(live.turn, command))
      return yield* Effect.fail(new HarnessError("turn-not-live", "That turn is not running."));
    return live;
  });

  const openSession = Effect.fnUntraced(function* (
    command: Extract<HarnessCommand, { type: "open" }>,
  ) {
    if (command.fresh && (command.nativeSessionId || command.requireResume || command.replayFrom))
      return yield* Effect.fail(
        new HarnessError("resume-failed", "A fresh session cannot resume."),
      );
    if (command.replayFrom && !command.nativeSessionId)
      return yield* Effect.fail(
        new HarnessError(
          "unsupported-capability",
          "History replay requires a native session to resume.",
        ),
      );
    for (;;) {
      yield* assertOpen();
      const pending = opening.get(command.sessionId);
      if (pending) {
        yield* pending.result;
        // Let an already-closed adapter report its exit before reusing the session.
        yield* Effect.yieldNow;
        continue;
      }
      const existing = sessions.get(command.sessionId);
      if (!existing) break;
      if (
        existing.ref.organizationId !== command.organizationId ||
        existing.ref.agentId !== command.agentId ||
        folderKind(existing.ref.folder) !== folderKind(command.folder)
      )
        return yield* Effect.fail(
          new HarnessError("session-conflict", "Session belongs to another agent folder."),
        );
      if (command.replayFrom)
        return yield* Effect.fail(
          new HarnessError(
            "session-conflict",
            "Close the open session before resuming with replay.",
          ),
        );
      const stale =
        command.fresh ||
        existing.epoch !== command.epoch ||
        !isDeepStrictEqual(existing.mcpServers, command.mcpServers) ||
        existing.workspace !== command.workspace ||
        (command.nativeSessionId !== undefined &&
          command.nativeSessionId !== existing.ref.nativeSessionId);
      if (!stale && (existing.state === "idle" || existing.state === "running")) {
        existing.idleSince = clock.now();
        return structuredClone({ ...existing.ref, disposition: "reused" as const });
      }
      if (!stale && existing.state === "draining")
        return yield* Effect.fail(
          new HarnessError("session-closing", "The session closes after its live turn."),
        );
      yield* closeSession(existing, existing.reason ?? "closed");
    }
    const scope = yield* Scope.make();
    const credentials = yield* Scope.fork(scope);
    const lifecycle: SessionLifecycle = {
      state: "opening",
      scope,
      credentials,
      mcpCredentials: yield* Scope.fork(credentials),
      mcpConnectionIds: command.mcpServers.map((server) => server.id),
    };
    const started = yield* Effect.cached(
      open(command, lifecycle).pipe(
        Effect.onError(() =>
          Effect.gen(function* () {
            if (nativeSessionMachine.canFire(lifecycle.state, "openFailed"))
              transitionSession(lifecycle, "openFailed");
            yield* Scope.close(lifecycle.scope, Exit.void);
          }),
        ),
        Effect.ensuring(Effect.sync(() => opening.delete(command.sessionId))),
      ),
    );
    opening.set(command.sessionId, {
      agentId: command.agentId,
      lifecycle,
      organizationId: command.organizationId,
      result: started,
    });
    return yield* started;
  });

  function cancelOpening(lifecycle: SessionLifecycle) {
    if (nativeSessionMachine.canFire(lifecycle.state, "close"))
      transitionSession(lifecycle, "close");
    lifecycle.reason ??= "closed";
    return Scope.close(lifecycle.credentials, Exit.void);
  }

  function waitForOpeningClose(pending: OpeningSession) {
    return Effect.gen(function* () {
      yield* Effect.exit(pending.result);
      const closing = pending.lifecycle.closed;
      if (closing) yield* closing;
    }).pipe(
      Effect.raceFirst(
        timeoutAfter(
          nativeCloseWaitMs,
          "The native session did not finish opening and closing in time.",
        ),
      ),
    );
  }

  const closeSessions = Effect.fnUntraced(function* (
    matches: (organizationId: string) => boolean,
    close: (live: LiveSession) => Lifecycle<void>,
  ) {
    const pending = [...opening.values()].filter((entry) => matches(entry.organizationId));
    for (const entry of pending) yield* cancelOpening(entry.lifecycle);
    // A newly connected adapter can be in both maps until its open completes.
    const closing = [...sessions.values()].filter(
      (live) =>
        matches(live.ref.organizationId) && !pending.some((entry) => entry.lifecycle === live),
    );
    return yield* closeFailures([...pending.map(waitForOpeningClose), ...closing.map(close)]);
  });

  const isIdle = (live: LiveSession) => live.state === "idle" && !live.adapter.compacting;
  function reapIfStillIdle(live: LiveSession) {
    const { idleSince } = live;
    return Effect.suspend(() =>
      isIdle(live) && live.idleSince === idleSince ? closeSession(live, "idle") : Effect.void,
    );
  }

  const reapEveryMs = Math.min(
    maxReapIntervalMs,
    Math.max(minReapIntervalMs, Math.floor(keepAliveMs / reapChecksPerKeepAlive)),
  );
  const reaper = yield* Effect.forkIn(
    Effect.gen(function* () {
      while (!disposed) {
        yield* hostDelay(clock, reapEveryMs);
        const now = clock.now();
        const idle = [...sessions.values()]
          .filter(isIdle)
          .sort((a, b) => a.idleSince - b.idleSince);
        const excess = idle.length - runtimeLimits.host.maxIdleSessions;
        const evictions = idle.filter(
          (live, index) => index < excess || now - live.idleSince >= keepAliveMs,
        );
        if (evictions.length) yield* closeFailures(evictions.map(reapIfStillIdle));
      }
    }),
    background,
    { startImmediately: true },
  );
  const startupPrune = yield* Effect.forkIn(
    agentFolders(accountDirectory).pipe(
      Effect.flatMap((folders) =>
        Effect.forEach(folders, prunePrefixes, {
          discard: true,
        }),
      ),
      Effect.ignore,
    ),
    background,
  );

  return {
    resetMcpConnection: Effect.fnUntraced(function* (
      input: Parameters<RuntimeHarnessHost["resetMcpConnection"]>[0],
    ) {
      yield* assertOpen();
      const matches = (organizationId: string, agentId: string, lifecycle: SessionLifecycle) =>
        organizationId === input.organizationId &&
        (!input.agentId || agentId === input.agentId) &&
        lifecycle.mcpConnectionIds.includes(input.connectionId);
      const pending = [...opening.values()].filter((entry) =>
        matches(entry.organizationId, entry.agentId, entry.lifecycle),
      );
      for (const entry of pending) yield* cancelOpening(entry.lifecycle);
      const live = [...sessions.values()].filter((entry) =>
        matches(entry.ref.organizationId, entry.ref.agentId, entry),
      );
      const failures = yield* closeFailures([
        ...pending.map(waitForOpeningClose),
        ...live.map((entry) =>
          Effect.gen(function* () {
            const closing = closeWhenIdle(entry, "configuration");
            yield* Scope.close(entry.mcpCredentials, Exit.void);
            yield* closing ?? Effect.void;
          }),
        ),
      ]);
      yield* closeResult(failures, "MCP sessions failed to reset.");
    }),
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
      yield* assertOpen();
      const key = `${scope.organizationId}/${scope.agentId}`;
      if (changingFiles.has(key))
        return yield* Effect.fail(new HarnessError("session-closing", "Skill files are busy."));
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
        return yield* Effect.fail(
          new HarnessError("turn-active", "Wait until this agent is idle to change skills."),
        );
      const failures = yield* closeFailures(
        live.map((session) => closeSession(session, "configuration")),
      );
      const [failure] = failures;
      if (failure) return yield* failure;
      yield* action(root);
    }, Effect.scoped),
    configure: Effect.fnUntraced(function* (
      configuration: HarnessConfiguration,
      conflicts: ReadonlySet<string>,
    ) {
      const closing: Lifecycle<void>[] = [];
      for (const live of sessions.values()) {
        if (live.ref.organizationId !== configuration.organizationId) continue;
        if (!conflicts.has(live.ref.agentId) && !configurationChanged(live, configuration))
          continue;
        const close = closeWhenIdle(live, "configuration");
        if (close) closing.push(close);
      }
      yield* closeResult(yield* closeFailures(closing), "Changed sessions failed to close.");
    }),
    execute: Effect.fn("harness.execute")(function* (
      command: HarnessCommand,
    ): Effect.fn.Return<HarnessCommandResult, HarnessError | NativeLifecycleError> {
      yield* assertOpen();
      switch (command.type) {
        case "open":
          return yield* openSession(command);
        case "turn": {
          const live = yield* session(command);
          if (changingFiles.has(`${command.organizationId}/${live.ref.agentId}`))
            return yield* Effect.fail(
              new HarnessError("session-closing", "Skill files are being updated."),
            );
          yield* turns.start(live, command);
          return;
        }
        case "steer": {
          const live = yield* sessionForTurn(command);
          if (!live.adapter.capabilities.steer || !live.adapter.steer)
            return yield* Effect.fail(
              new HarnessError("steer-unsupported", "This harness cannot steer a live turn."),
            );
          yield* live.adapter.steer({
            inputId: command.inputId,
            text: command.text,
            submissionId: command.submissionId,
          });
          return;
        }
        case "interrupt": {
          const live = sessions.get(command.sessionId);
          const turn = live?.turn;
          if (!live || live.ref.organizationId !== command.organizationId || !turn)
            return yield* Effect.fail(
              new HarnessError("no-live-turn", "No turn is running in this session."),
            );
          if (live.state === "closing" || !matchesTurn(turn, command))
            return yield* Effect.fail(
              new HarnessError("no-live-turn", "That turn is not running."),
            );
          return yield* turns.interrupt(live, turn);
        }
        case "respond":
          yield* (yield* session(command)).adapter.respond(command.requestId, command.response);
          return;
        case "compact": {
          const live = yield* session(command);
          if (!live.adapter.capabilities.compact || !live.adapter.compact)
            return yield* Effect.fail(
              new HarnessError("compact-unsupported", "This harness cannot compact."),
            );
          if (live.turn)
            return yield* Effect.fail(new HarnessError("turn-active", "Compact between turns."));
          yield* live.adapter.compact().pipe(
            Effect.ensuring(
              Effect.sync(() => {
                live.idleSince = clock.now();
              }),
            ),
          );
          return;
        }
        case "inspect-session": {
          const live = yield* session(command, false);
          const turn = live.turn;
          const inspection = live.adapter.inspect ? yield* live.adapter.inspect() : { cursors: [] };
          return yield* Effect.try({
            try: () => {
              const result = harnessSessionInspectionSchema.parse(inspection);
              const cancellable = result.cancellable ?? [];
              result.cancellable = [];
              delete result.turnId;
              const active = live.state === "running" || live.state === "draining";
              if (turn && live.turn === turn && active) {
                result.turnId = turn.turnId;
                if (live.adapter.cancelWork) result.cancellable = cancellable;
              }
              return result;
            },
            catch: (cause) => new NativeLifecycleError({ cause }),
          });
        }
        case "cancel-work": {
          const live = yield* sessionForTurn(command);
          if (!live.adapter.cancelWork)
            return yield* Effect.fail(
              new HarnessError(
                "unsupported-capability",
                "This harness cannot cancel individual work.",
              ),
            );
          const target = harnessCancellationTargetSchema.safeParse(command.target);
          if (!target.success)
            return yield* Effect.fail(
              new HarnessError("invalid-command", "The cancellation target is invalid."),
            );
          yield* live.adapter.cancelWork(target.data);
          return;
        }
        case "close": {
          const pending = opening.get(command.sessionId);
          if (pending?.organizationId === command.organizationId) {
            yield* cancelOpening(pending.lifecycle);
            yield* waitForOpeningClose(pending);
          }
          const live = sessions.get(command.sessionId);
          if (live && live.ref.organizationId === command.organizationId)
            yield* closeSession(live, "closed");
        }
      }
    }),
    closeOrganization: Effect.fnUntraced(function* (organizationId: string) {
      yield* assertOpen();
      const results = yield* closeSessions(
        (id) => id === organizationId,
        Effect.fnUntraced(function* (live: LiveSession) {
          const idle = closeWhenIdle(live, "closed");
          if (idle) return yield* idle;
          yield* live.adapter
            .interrupt()
            .pipe(Effect.ignore, Effect.raceFirst(hostDelay(clock, nativeCloseWaitMs)));
          yield* closeSession(live, "closed");
        }),
      );
      yield* closeResult(results, "Harness sessions failed to close.");
    }),
    dispose: Effect.fnUntraced(
      function* () {
        disposed = true;
        yield* Fiber.interrupt(reaper);
        const results = yield* closeSessions(
          () => true,
          (live) => closeSession(live, "closed"),
        );
        sessions.clear();
        yield* Fiber.await(startupPrune);
        const cleanup = yield* closeFailures([...(mcp ? [mcp.close()] : []), servers.close()]);
        yield* closeResult([...results, ...cleanup], "Harness host disposal failed.");
      },
      Effect.ensuring(Scope.close(background, Exit.void)),
    ),
  };
});

export type HostSessions = Effect.Success<ReturnType<typeof createHostSessions>>;

import type {
  HarnessCommand,
  ToolProvider,
  TurnResult,
} from "@substrate/contracts/harness-runtime";

import { diagnosticError, diagnosticLog } from "../acp/connection/diagnostics.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { NativeLifecycleError, type Lifecycle } from "../native.ts";
import { hostDelay } from "./lifecycle.ts";
import { nativeSessionMachine, transitionSession } from "./session-machine.ts";
import type { EmitHostEvent, HostClock, LiveSession, LiveTurn } from "./types.ts";
import { Cause, Deferred, Effect } from "effect";

interface TurnControllerOptions<Binding> {
  clock: HostClock;
  provider?: ToolProvider<Binding>;
  interruptGraceMs?: number;
  emit: EmitHostEvent;
  onDrained(live: LiveSession): Lifecycle<void>;
}

const failedTurn: TurnResult = {
  status: "failed",
  error: "Native turn failed. Check native authentication and configuration.",
};

function bindTurn<Binding>(
  provider: ToolProvider<Binding>,
  command: Extract<HarnessCommand, { type: "turn" }>,
) {
  return Effect.try({
    try: () => provider.bind(command.context, command.turnId),
    catch: (cause) =>
      new HarnessError("invalid-turn-context", "Turn context belongs to another turn.", { cause }),
  });
}

/** Owns terminal turn results, MCP binding, and interrupt escalation. */
export function createTurnController<Binding>(options: TurnControllerOptions<Binding>) {
  const { clock, provider, emit } = options;
  const graceMs = options.interruptGraceMs ?? runtimeLimits.host.interruptGraceMs;
  return {
    start: Effect.fn("harness.startTurn")(function* (
      live: LiveSession,
      command: Extract<HarnessCommand, { type: "turn" }>,
    ) {
      if (live.turn)
        return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      if (!nativeSessionMachine.canFire(live.state, "startTurn"))
        return yield* Effect.fail(new HarnessError("not-connected", "The session is closing."));
      if (!command.input.text.trim())
        return yield* Effect.fail(new HarnessError("empty-input", "Turn input is empty."));
      const bound = provider && {
        turnId: command.turnId,
        binding: yield* bindTurn(provider, command),
      };
      const settled = yield* Deferred.make<void>();
      const forced = yield* Deferred.make<TurnResult>();
      const interruptRequested = yield* Deferred.make<void>();
      const turn: LiveTurn = {
        turnId: command.turnId,
        generation: command.generation,
        settled,
        force: (result) => {
          Deferred.doneUnsafe(forced, Effect.succeed(result));
        },
        escalateInterrupt: () => {
          Deferred.doneUnsafe(interruptRequested, Effect.void);
        },
      };
      transitionSession(live, "startTurn");
      live.turn = turn;
      live.diagnostics.turnId = turn.turnId;
      live.diagnostics.generation = turn.generation;
      const log = diagnosticLog(live.log, { turnId: turn.turnId, generation: turn.generation });
      log("harness.turn.started", { level: "info", mode: command.mode });
      if (bound) live.lease?.bind(bound);
      const scope = { sessionId: live.ref.id, organizationId: live.ref.organizationId };
      emit(scope, { type: "turn.started" }, turn);
      const native = live.adapter.turn(command.input, { mode: command.mode }).pipe(
        Effect.catchCause((cause) => {
          const error = Cause.squash(cause);
          log("harness.turn.failed", {
            level: "error",
            ...diagnosticError(error instanceof NativeLifecycleError ? error.cause : error),
          });
          return Effect.succeed(failedTurn);
        }),
      );
      yield* Effect.forkIn(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              turn.escalateInterrupt = undefined;
              if (live.turn !== turn) return;
              live.lease?.unbind();
              live.turn = undefined;
              live.diagnostics.turnId = null;
              live.diagnostics.generation = null;
              live.idleSince = clock.now();
              if (live.state === "running") transitionSession(live, "finishTurn");
            }),
          );
          yield* Deferred.await(interruptRequested).pipe(
            Effect.andThen(hostDelay(clock, graceMs)),
            Effect.tap(() =>
              Effect.sync(() => {
                if (live.turn !== turn) return;
                live.log("harness.turn.interrupt-forced", {
                  level: "warn",
                  deadlineMs: graceMs,
                });
                live.reason ??= "closed";
                if (nativeSessionMachine.canFire(live.state, "drain"))
                  transitionSession(live, "drain");
                turn.force({
                  status: "interrupted",
                  error: "The harness did not confirm the interrupt.",
                });
              }),
            ),
            Effect.forkScoped({ startImmediately: true }),
          );
          return yield* Effect.raceFirst(native, Deferred.await(forced));
        }).pipe(
          Effect.scoped,
          Effect.tap((result) =>
            Effect.sync(() => {
              emit(scope, { type: "turn.completed", result }, turn);
              log("harness.turn.completed", { level: "info", status: result.status });
            }),
          ),
          Effect.ensuring(Deferred.succeed(settled, undefined)),
          Effect.andThen(
            Effect.suspend(() =>
              live.state === "draining" ? options.onDrained(live) : Effect.void,
            ),
          ),
        ),
        live.scope,
        { startImmediately: true },
      );
    }),
    interrupt(live: LiveSession, turn: LiveTurn) {
      turn.escalateInterrupt?.();
      live.log("harness.turn.interrupt-requested", { level: "info" });
      return live.adapter
        .interrupt()
        .pipe(Effect.raceFirst(Deferred.await(turn.settled).pipe(Effect.as({}))));
    },
  };
}

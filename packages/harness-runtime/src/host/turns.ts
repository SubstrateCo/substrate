import type {
  HarnessCommand,
  ToolProvider,
  TurnResult,
} from "@substrate/contracts/harness-runtime";

import { diagnosticError, diagnosticLog } from "../acp/connection/diagnostics.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeSessionMachine, transitionSession } from "./session-machine.ts";
import type { EmitHostEvent, HostClock, LiveSession, LiveTurn } from "./types.ts";

interface TurnControllerOptions<Binding> {
  clock: HostClock;
  provider?: ToolProvider<Binding>;
  interruptGraceMs?: number;
  emit: EmitHostEvent;
  onDrained(live: LiveSession): Promise<void> | undefined;
}

const failedTurn: TurnResult = {
  status: "failed",
  error: "Native turn failed. Check native authentication and configuration.",
};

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

/** Owns terminal turn results, MCP binding, and interrupt escalation. */
export function createTurnController<Binding>(options: TurnControllerOptions<Binding>) {
  const { clock, provider, emit } = options;
  const graceMs = options.interruptGraceMs ?? runtimeLimits.host.interruptGraceMs;
  return {
    start(live: LiveSession, command: Extract<HarnessCommand, { type: "turn" }>) {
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
      live.diagnostics.turnId = turn.turnId;
      live.diagnostics.generation = turn.generation;
      const log = diagnosticLog(live.log, { turnId: turn.turnId, generation: turn.generation });
      log("harness.turn.started", { level: "info", mode: command.mode });
      if (bound) live.lease?.bind(bound);
      const scope = { sessionId: live.ref.id, organizationId: live.ref.organizationId };
      emit(scope, { type: "turn.started" }, turn);
      const native = Promise.resolve()
        .then(() => live.adapter.turn(command.input, { mode: command.mode }))
        // oxlint-disable-next-line deslop/no-unknown-parameters -- Classifies a caught adapter exception before returning a safe result.
        .catch((error: unknown) => {
          log("harness.turn.failed", { level: "error", ...diagnosticError(error) });
          return failedTurn;
        });
      void Promise.race([native, forced.promise]).then((result) => {
        turn.cancelInterrupt?.();
        emit(scope, { type: "turn.completed", result }, turn);
        log("harness.turn.completed", { level: "info", status: result.status });
        if (live.turn === turn) {
          live.lease?.unbind();
          live.turn = undefined;
          live.diagnostics.turnId = null;
          live.diagnostics.generation = null;
          live.idleSince = clock.now();
          if (live.state === "running") transitionSession(live, "finishTurn");
        }
        settled.resolve();
        if (live.state === "draining") void options.onDrained(live)?.catch(() => {});
      });
    },
    interrupt(live: LiveSession, turn: LiveTurn) {
      if (!turn.cancelInterrupt)
        turn.cancelInterrupt = clock.later(() => {
          if (live.turn !== turn) return;
          live.log("harness.turn.interrupt-forced", { level: "warn", deadlineMs: graceMs });
          turn.force({
            status: "interrupted",
            error: "The harness did not confirm the interrupt.",
          });
          live.reason ??= "closed";
          if (nativeSessionMachine.canFire(live.state, "drain")) transitionSession(live, "drain");
        }, graceMs);
      live.log("harness.turn.interrupt-requested", { level: "info" });
      return live.adapter.interrupt();
    },
  };
}

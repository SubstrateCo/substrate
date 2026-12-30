import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeCall } from "../native.ts";
import { diagnosticError, diagnosticLog, type AcpDiagnosticLog } from "./connection/diagnostics.ts";
import type { AcpPromptResult } from "./driver.ts";
import { promptError, requestError } from "./requests/request-errors.ts";
import { Deferred, Effect, type Fiber, FiberSet, Result } from "effect";

export function cancelTimer(timer: Fiber.Fiber<void> | undefined): undefined {
  timer?.interruptUnsafe();
  return undefined;
}

export const delegatedCancelError = () =>
  new HarnessError("request-cancelled", "Interrupted before delegated work settled.");

export interface DriverTurn {
  readonly done: Deferred.Deferred<AcpPromptResult, HarnessError>;
  readonly run: <A>(task: Effect.Effect<A>) => Fiber.Fiber<A>;
  readonly deadline: (milliseconds: number, expire: () => void) => Fiber.Fiber<void>;
  subagents: Set<string>;
  heldForSubagents: boolean;
  awaitFollowUp: boolean;
  cancelled: boolean;
  cancelling?: boolean;
  quiet?: Fiber.Fiber<void>;
  childDeadline?: Fiber.Fiber<void>;
}

export abstract class DriverTurns<T extends DriverTurn> {
  protected readonly log;
  protected turn: T | undefined;

  constructor(log?: AcpDiagnosticLog) {
    this.log = diagnosticLog(log);
  }

  protected run<R>(
    send: (signal: AbortSignal) => Promise<R>,
    awaitFollowUp: boolean,
    create: (turn: DriverTurn) => T,
    onSuccess: (turn: T, response: R) => void,
  ) {
    return Effect.gen({ self: this }, function* () {
      if (this.turn)
        return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      const done = yield* Deferred.make<AcpPromptResult, HarnessError>();
      const tasks = yield* FiberSet.make();
      const run = yield* FiberSet.runtime(tasks)();
      const turn = create({
        done,
        run,
        deadline: (milliseconds, expire) => run(Effect.delay(Effect.sync(expire), milliseconds)),
        subagents: new Set(),
        heldForSubagents: false,
        awaitFollowUp,
        cancelled: false,
      });
      this.turn = turn;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (this.turn === turn) this.clear(turn);
        }),
      );
      this.log("acp.turn.started", { level: "info" });
      run(
        nativeCall(send).pipe(
          Effect.match({
            onSuccess: (response) => onSuccess(turn, response),
            onFailure: (error) => this.end(turn, promptError(error)),
          }),
        ),
      );
      return yield* Deferred.await(done);
    }).pipe(Effect.scoped);
  }

  beginCancel() {
    const turn = this.turn;
    if (!turn) return;
    turn.cancelled = true;
    turn.cancelling = true;
    turn.quiet = cancelTimer(turn.quiet);
  }

  fail(error: Error) {
    if (this.turn) this.end(this.turn, requestError(error, error.message));
  }

  protected boundChildren(turn: T) {
    turn.childDeadline ??= turn.deadline(runtimeLimits.acp.subagentWaitMs, () => {
      this.log("acp.turn.wait-expired", { level: "warn", reason: "subagents" });
      this.end(turn, new HarnessError("timeout", "Timed out waiting for subagents to finish."));
    });
  }

  protected waitForChildren(turn: T) {
    turn.quiet = cancelTimer(turn.quiet);
    this.log("acp.turn.waiting", { level: "info", reason: "subagents" });
    this.boundChildren(turn);
  }

  protected waitForFollowUp(turn: T, extended: boolean, expire: () => void) {
    if (turn.quiet) return;
    const { followUpGraceMs, quietGraceMs } = runtimeLimits.acp;
    const deadlineMs = extended ? followUpGraceMs : quietGraceMs;
    this.log("acp.turn.waiting", { level: "info", reason: "background-follow-up", deadlineMs });
    turn.quiet = turn.deadline(deadlineMs, expire);
  }

  protected complete(turn: T, result: AcpPromptResult) {
    if (this.turn !== turn) return;
    // Duplicate receipts return only the stop reason; usage belongs to the first completion.
    this.clear(turn, Result.succeed({ stopReason: result.stopReason }));
    this.log("acp.turn.ended", { level: "info", stopReason: result.stopReason });
    Deferred.doneUnsafe(turn.done, Effect.succeed(result));
  }

  protected end(turn: T, error: HarnessError) {
    if (this.turn !== turn) return;
    this.clear(turn, Result.fail(error));
    this.log("acp.turn.failed", { level: "error", ...diagnosticError(error) });
    Deferred.doneUnsafe(turn.done, Effect.fail(error));
  }

  private clear(turn: T, outcome?: Result.Result<AcpPromptResult, HarnessError>) {
    this.turn = undefined;
    this.onClear(turn, outcome);
  }

  protected abstract onClear(turn: T, outcome?: Result.Result<AcpPromptResult, HarnessError>): void;
}

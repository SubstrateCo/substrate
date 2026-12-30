import type { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { diagnosticError, diagnosticLog, type AcpDiagnosticLog } from "./connection/diagnostics.ts";
import type { AcpPromptResult } from "./driver.ts";
import { requestError } from "./requests/request-errors.ts";
import {
  cancelTimer,
  markCancelling,
  runTurnPrompt,
  subagentTimeoutError,
  type TurnScope,
} from "./turn-scope.ts";
import { Deferred, Effect, type Fiber, Result } from "effect";

export interface DriverTurn extends TurnScope {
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
    return runTurnPrompt({
      hasTurn: () => this.turn !== undefined,
      create: (scope) =>
        create({
          ...scope,
          subagents: new Set(),
          heldForSubagents: false,
          awaitFollowUp,
          cancelled: false,
        }),
      register: (turn) => {
        this.turn = turn;
      },
      isCurrent: (turn) => this.turn === turn,
      clear: (turn) => this.clear(turn),
      log: this.log,
      send,
      onSuccess,
      onFailure: (turn, error) => this.end(turn, error),
    });
  }

  beginCancel() {
    if (this.turn) markCancelling(this.turn);
  }

  fail(error: Error) {
    if (this.turn) this.end(this.turn, requestError(error, error.message));
  }

  protected boundChildren(turn: T) {
    turn.childDeadline ??= turn.deadline(runtimeLimits.acp.subagentWaitMs, () => {
      this.log("acp.turn.wait-expired", { level: "warn", reason: "subagents" });
      this.end(turn, subagentTimeoutError());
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

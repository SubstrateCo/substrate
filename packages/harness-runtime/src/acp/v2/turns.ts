/**
 * Turns over the v2 prompt lifecycle. A session/prompt response only acknowledges insertion
 * (PromptResponse, dist/v2/unstable/schema/types.gen.d.ts:4309); the turn ends with an idle
 * state_update (IdleStateUpdate :3977). States are snapshots: a repeated idle is not another
 * completion, so only an idle after active work ends a turn.
 *
 * The SDK does not order a response against notifications, so insertion position comes from
 * the user_message update with the response's messageId: notifications keep wire order. A
 * submission inserted after the turn's idle starts more foreground work, and the turn waits
 * for that work's idle too.
 *
 * Idle ends foreground work only. Track active children from background snapshots and
 * mirrored subagent_update states (types.gen.d.ts:4035, :5748). After the last child
 * finishes, allow quietGraceMs for an automatic follow-up to join this turn.
 */
import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import { nativeCall, type NativeLifecycleError } from "../../native.ts";
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "../connection/diagnostics.ts";
import type { AcpPromptResult, AcpSteerOutcome } from "../driver.ts";
import { requestError } from "../requests/request-errors.ts";
import { stopResultV2 } from "./events.ts";
import {
  StateUpdate,
  BackgroundWork,
  type SubagentUpdate,
  type IdleStateUpdate,
  type PromptResponse,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { Deferred, Effect, FiberSet, Result, Fiber } from "effect";
import { z } from "zod";

const { insertionGraceMs, quietGraceMs, subagentWaitMs } = runtimeLimits.acp;

const cancelledCode = -32800;
const errorCode = z.object({ code: z.number() });

interface Submission {
  steer: boolean;
  acked: boolean;
  settled: boolean;
  messageId?: string;
  withdraw: AbortController;
  timer?: Fiber.Fiber<void>;
}

interface Turn {
  deadline(milliseconds: number, expire: () => void): Fiber.Fiber<void>;
  run<A>(task: Effect.Effect<A>): Fiber.Fiber<A>;
  active: boolean;
  idle?: IdleStateUpdate;
  /** Last known active children, scoped to this turn. */
  subagents: Set<string>;
  childDeadline?: Fiber.Fiber<void>;
  /** Whether a subagent was listed during the turn: its end may start a follow-up. */
  heldForSubagents: boolean;
  /** Whether session/cancel was sent during the turn. */
  cancelled: boolean;
  quiet?: Fiber.Fiber<void>;
  submissions: Submission[];
  done: Deferred.Deferred<AcpPromptResult, HarnessError>;
}

export type SendPrompt = (signal?: AbortSignal) => Promise<PromptResponse>;

export class SessionTurns {
  private readonly log;
  private state: "idle" | "active" | "unknown" = "idle";
  private turn: Turn | undefined;
  private readonly inserted = new Set<string>();

  constructor(
    private readonly ended: () => void,
    log?: AcpDiagnosticLog,
  ) {
    this.log = diagnosticLog(log);
  }

  onSubagent({ sessionId, state }: SubagentUpdate) {
    const turn = this.turn;
    if (!turn || !state) return;
    if (
      StateUpdate.isRunning(state) ||
      StateUpdate.isRequiresAction(state) ||
      (StateUpdate.isIdle(state) && state.background?.length)
    ) {
      turn.subagents.add(sessionId);
      turn.heldForSubagents = true;
    } else if (StateUpdate.isIdle(state) && state.background?.length === 0) {
      turn.subagents.delete(sessionId);
    } else return;
    if (turn.idle) this.finish(turn);
  }

  onState(update: StateUpdate) {
    const turn = this.turn;
    if (StateUpdate.isRunning(update) || StateUpdate.isRequiresAction(update)) {
      this.log("acp.turn.state", {
        level: "info",
        state: StateUpdate.isRunning(update) ? "running" : "requires-action",
        owned: !!turn,
      });
      this.state = "active";
      if (turn) {
        this.snapshot(turn, update.background);
        turn.active = true;
        turn.idle = undefined;
        if (turn.quiet) {
          this.log("acp.turn.wait-cancelled", { level: "info", reason: "background-follow-up" });
          turn.quiet.interruptUnsafe();
          turn.quiet = undefined;
        }
        turn.childDeadline?.interruptUnsafe();
        turn.childDeadline = undefined;
        if (!turn.subagents.size) turn.heldForSubagents = false;
      }
      return;
    }
    if (StateUpdate.isIdle(update)) {
      this.log("acp.turn.state", {
        level: "info",
        state: "idle",
        owned: !!turn,
        subagents: update.background?.some(BackgroundWork.isSubagent) ?? "unknown",
        stopReason: update.stopReason ?? "unknown",
      });
      this.state = "idle";
      if (!turn) return;
      this.snapshot(turn, update.background);
      if (!turn.active) {
        if (turn.idle) this.finish(turn);
        return;
      }
      turn.active = false;
      turn.idle = update;
      for (const submission of turn.submissions)
        if (submission.steer && !submission.acked) submission.withdraw.abort();
      this.finish(turn);
      return;
    }
    // unknown and future states are not idle (prompt-lifecycle "Session states").
    this.state = "unknown";
    if (turn && StateUpdate.isUnknown(update)) {
      this.snapshot(turn, update.background);
      if (turn.idle) this.finish(turn);
    }
    this.log("acp.turn.state", { level: "warn", state: "unknown", owned: !!turn });
  }

  private snapshot(turn: Turn, background: BackgroundWork[] | null | undefined) {
    // Only a concrete parent snapshot supersedes child reports. Omission is unknown.
    if (!background) return;
    turn.subagents = new Set(
      background.filter(BackgroundWork.isSubagent).map((item) => item.sessionId),
    );
    if (turn.subagents.size) turn.heldForSubagents = true;
  }

  onUserMessage(messageId: string) {
    const turn = this.turn;
    if (!turn) return;
    this.inserted.add(messageId);
    const match = turn.submissions.find((entry) => entry.messageId === messageId);
    this.log("acp.prompt.inserted", { level: "info", matchedSubmission: !!match });
    if (turn.idle && (match || turn.submissions.some((entry) => !entry.acked)))
      turn.idle = undefined;
    if (match) this.settle(turn, match);
  }

  runPrompt(send: SendPrompt) {
    return Effect.gen({ self: this }, function* () {
      if (this.turn)
        return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      const done = yield* Deferred.make<AcpPromptResult, HarnessError>();
      // SDK notifications are synchronous. Their deadlines belong to this prompt's scope.
      const tasks = yield* FiberSet.make();
      const fork = yield* FiberSet.runtime(tasks)();
      const turn: Turn = {
        run: fork,
        deadline: (milliseconds, expire) =>
          fork(Effect.sleep(milliseconds).pipe(Effect.andThen(Effect.sync(expire)))),
        active: this.state === "active",
        subagents: new Set(),
        heldForSubagents: false,
        cancelled: false,
        submissions: [],
        done,
      };
      this.turn = turn;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (this.turn === turn) this.clear();
        }),
      );
      this.log("acp.turn.started", { level: "info" });
      const submission = this.submit(turn, false);
      fork(
        nativeCall(send).pipe(
          Effect.match({
            onSuccess: (response) => this.ack(turn, submission, response),
            onFailure: ({ cause }) =>
              this.end(
                turn,
                requestError(cause, cause instanceof Error ? cause.message : "ACP prompt failed."),
              ),
          }),
        ),
      );
      return yield* Deferred.await(done);
    }).pipe(Effect.scoped);
  }

  readonly steer = Effect.fnUntraced({ self: this }, function* (send: SendPrompt): Effect.fn.Return<
    AcpSteerOutcome,
    NativeLifecycleError
  > {
    const turn = this.turn;
    if (!turn) return "promptRequired";
    const submission = this.submit(turn, true);
    // Idle requests withdrawal but the agent can still confirm insertion. Only
    // teardown interrupts the wait for that answer.
    const outcome = yield* Fiber.join(
      turn.run(
        Effect.result(
          nativeCall((signal) => send(AbortSignal.any([signal, submission.withdraw.signal]))),
        ),
      ),
    );
    if (Result.isFailure(outcome)) {
      const error = outcome.failure.cause;
      if (this.turn === turn) this.settle(turn, submission);
      if (errorCode.safeParse(error).data?.code === cancelledCode) return "promptRequired";
      return yield* outcome.failure;
    }
    if (this.turn === turn) this.ack(turn, submission, outcome.success);
    return "injected";
  });

  /**
   * session/cancel stops foreground work only (CancelSessionNotification). If that work had
   * already ended, its stop reason stands and the agent sends no further idle, so the turn
   * stops waiting for background work and ends with the idle it has.
   */
  cancel() {
    const turn = this.turn;
    if (!turn) return;
    turn.cancelled = true;
    this.finish(turn);
  }

  fail(error: Error) {
    if (this.turn) this.end(this.turn, requestError(error, error.message));
  }

  private submit(turn: Turn, steer: boolean) {
    const submission: Submission = {
      steer,
      acked: false,
      settled: false,
      withdraw: new AbortController(),
    };
    turn.submissions.push(submission);
    return submission;
  }

  private ack(turn: Turn, submission: Submission, response: PromptResponse) {
    if (this.turn !== turn) return;
    submission.acked = true;
    submission.messageId = response.messageId;
    this.log("acp.prompt.acknowledged", {
      level: "info",
      steer: submission.steer,
      insertionObserved: this.inserted.has(response.messageId),
    });
    if (!turn.idle || this.inserted.has(response.messageId)) {
      this.settle(turn, submission);
      return;
    }
    this.log("acp.turn.waiting", {
      level: "info",
      reason: "insertion",
      deadlineMs: insertionGraceMs,
    });
    submission.timer = turn.deadline(insertionGraceMs, () => {
      this.log("acp.turn.wait-expired", { level: "warn", reason: "insertion" });
      this.settle(turn, submission);
    });
  }

  private settle(turn: Turn, submission: Submission) {
    if (submission.settled) return;
    submission.settled = true;
    submission.timer?.interruptUnsafe();
    this.finish(turn);
  }

  private finish(turn: Turn) {
    if (this.turn !== turn || !turn.idle) return;
    const pending = turn.submissions.filter((entry) => !entry.settled).length;
    if (pending) {
      this.log("acp.turn.waiting", { level: "info", reason: "submissions", pending });
      return;
    }
    // A cancel does not stop listed background work (prompt-lifecycle "Cancellation"), so the
    // turn ends at the cancelled idle, or at once with the idle's own stop reason when the
    // cancel came after the foreground ended.
    if (turn.idle.stopReason !== "cancelled" && !turn.cancelled) {
      if (turn.subagents.size) {
        turn.quiet?.interruptUnsafe();
        turn.quiet = undefined;
        this.log("acp.turn.waiting", { level: "info", reason: "subagents" });
        turn.childDeadline ??= turn.deadline(subagentWaitMs, () => {
          this.log("acp.turn.wait-expired", { level: "warn", reason: "subagents" });
          this.end(turn, new HarnessError("timeout", "Timed out waiting for subagents to finish."));
        });
        return;
      }
      turn.childDeadline?.interruptUnsafe();
      turn.childDeadline = undefined;
      if (turn.heldForSubagents) {
        if (turn.quiet) return;
        this.log("acp.turn.waiting", {
          level: "info",
          reason: "background-follow-up",
          deadlineMs: quietGraceMs,
        });
        turn.quiet = turn.deadline(quietGraceMs, () => {
          turn.quiet = undefined;
          this.log("acp.turn.wait-expired", { level: "info", reason: "background-follow-up" });
          if (turn.subagents.size || turn.submissions.some((entry) => !entry.settled)) return;
          this.resolve(turn);
        });
        return;
      }
    }
    this.resolve(turn);
  }

  private resolve(turn: Turn) {
    if (this.turn !== turn || !turn.idle) return;
    const result = stopResultV2(turn.idle);
    if (result instanceof HarnessError) {
      this.end(turn, result);
      return;
    }
    this.clear();
    this.log("acp.turn.ended", { level: "info", stopReason: result.stopReason });
    Deferred.doneUnsafe(turn.done, Effect.succeed(result));
  }

  private end(turn: Turn, error: HarnessError) {
    if (this.turn !== turn) return;
    this.clear();
    this.log("acp.turn.failed", { level: "error", ...diagnosticError(error) });
    Deferred.doneUnsafe(turn.done, Effect.fail(error));
  }

  private clear() {
    this.turn = undefined;
    this.inserted.clear();
    this.ended();
  }
}

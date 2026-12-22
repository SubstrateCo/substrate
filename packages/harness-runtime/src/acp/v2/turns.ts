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
 * finishes, allow quietGraceMs for an automatic follow-up to join this turn. Opted-in
 * normal completions with children still active at foreground idle get followUpGraceMs.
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

const { insertionGraceMs, quietGraceMs, followUpGraceMs, subagentWaitMs } = runtimeLimits.acp;

const cancelledCode = -32800;
const errorCode = z.object({ code: z.number() });

interface Submission {
  steer: boolean;
  acked: boolean;
  settled: boolean;
  duplicate?: boolean;
  idleAfterAck?: boolean;
  messageId?: string;
  withdraw: AbortController;
  timer?: Fiber.Fiber<void>;
}

interface InsertedMessage {
  turn?: number;
  observed: boolean;
  afterIdle?: number;
  outcome?: Result.Result<AcpPromptResult, HarnessError>;
}

interface Turn {
  id: number;
  keyed: boolean;
  startedIdle: boolean;
  deadline(milliseconds: number, expire: () => void): Fiber.Fiber<void>;
  run<A>(task: Effect.Effect<A>): Fiber.Fiber<A>;
  active: boolean;
  idle?: IdleStateUpdate;
  idleSequence: number;
  /** Last known active children, scoped to this turn. */
  subagents: Set<string>;
  background: Set<string>;
  childDeadline?: Fiber.Fiber<void>;
  /** Whether a subagent was listed during the turn: its end may start a follow-up. */
  heldForSubagents: boolean;
  awaitFollowUp: boolean;
  /** Children were still active when this foreground run ended normally. */
  followUpPending: boolean;
  /** Whether session/cancel was sent during the turn. */
  cancelled: boolean;
  cancelling?: boolean;
  quiet?: Fiber.Fiber<void>;
  submissions: Submission[];
  done: Deferred.Deferred<AcpPromptResult, HarnessError>;
}

export type SendPrompt = (signal?: AbortSignal) => Promise<PromptResponse>;

export class SessionTurns {
  private readonly log;
  private state: "idle" | "active" | "unknown" = "idle";
  private turn: Turn | undefined;
  private nextTurn = 0;
  private resumed = false;
  private readonly inserted = new Map<string, InsertedMessage>();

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
        turn.followUpPending = false;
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
      turn.idleSequence++;
      turn.followUpPending =
        turn.awaitFollowUp && update.stopReason === "end_turn" && turn.subagents.size > 0;
      for (const submission of turn.submissions) {
        if (submission.acked) submission.idleAfterAck = true;
        if (submission.steer && !submission.acked) submission.withdraw.abort();
      }
      this.boundRetainedReceipt(turn);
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
    turn.subagents.clear();
    turn.background.clear();
    for (const item of background) {
      if (BackgroundWork.isSubagent(item)) turn.subagents.add(item.sessionId);
      else if (BackgroundWork.isToolCall(item)) turn.background.add(`tool_call:${item.toolCallId}`);
      else if (BackgroundWork.isTerminal(item)) turn.background.add(`terminal:${item.terminalId}`);
      else turn.background.add(`unknown:${item.type}`);
    }
    if (turn.subagents.size) turn.heldForSubagents = true;
  }

  onWorkFinished(type: "tool_call" | "terminal", id: string) {
    const turn = this.turn;
    if (!turn || !turn.background.delete(`${type}:${id}`)) return;
    if (turn.idle) this.finish(turn);
  }

  onUserMessage(messageId: string) {
    const previous = this.inserted.get(messageId);
    if (previous?.observed) return;
    const turn = this.turn;
    const message: InsertedMessage = previous ?? { turn: turn?.id, observed: false };
    message.observed = true;
    // Receipt history needs insertion order, not the idle's background and metadata.
    message.afterIdle = turn?.idle ? turn.idleSequence : undefined;
    this.inserted.set(messageId, message);
    if (!turn) return;
    if (message.turn !== turn.id) return;
    const matches = turn.submissions.filter((entry) => entry.messageId === messageId);
    this.log("acp.prompt.inserted", { level: "info", matchedSubmission: !!matches.length });
    if (turn.idle) {
      const insertedAfterIdle = matches.some((entry) => !entry.idleAfterAck);
      const awaitingReceipt = !matches.length && turn.submissions.some((entry) => !entry.acked);
      const primaryMatch = matches.some((entry) => !entry.steer);
      const primaryPending = !matches.length && !turn.submissions[0].acked;
      // A primary prompt sent from idle owns the run we observed, even when its
      // user-message update and receipt arrive after that run ended.
      const completedPrimary = turn.startedIdle && (primaryMatch || primaryPending);
      if (!completedPrimary && (insertedAfterIdle || awaitingReceipt)) turn.idle = undefined;
    }
    for (const match of matches) this.settle(turn, match);
  }

  resume() {
    this.resumed = true;
  }

  runPrompt(send: SendPrompt, keyed = false, awaitFollowUp = false) {
    return Effect.gen({ self: this }, function* () {
      if (this.turn)
        return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      const done = yield* Deferred.make<AcpPromptResult, HarnessError>();
      // SDK notifications are synchronous. Their deadlines belong to this prompt's scope.
      const tasks = yield* FiberSet.make();
      const fork = yield* FiberSet.runtime(tasks)();
      const turn: Turn = {
        id: ++this.nextTurn,
        keyed,
        startedIdle: this.state === "idle",
        run: fork,
        deadline: (milliseconds, expire) =>
          fork(Effect.sleep(milliseconds).pipe(Effect.andThen(Effect.sync(expire)))),
        active: this.state === "active",
        idleSequence: 0,
        subagents: new Set(),
        background: new Set(),
        heldForSubagents: false,
        awaitFollowUp,
        followUpPending: false,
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
    return submission.duplicate ? "duplicate" : "injected";
  });

  /**
   * session/cancel stops foreground work only (CancelSessionNotification). Known delegated
   * work requires retirement: fail the prompt so the adapter revokes its MCP lease and the
   * host closes the native session, even if the foreground had already ended.
   */
  beginCancel() {
    if (!this.turn) return;
    this.turn.cancelled = true;
    this.turn.cancelling = true;
    this.turn.quiet?.interruptUnsafe();
    this.turn.quiet = undefined;
  }

  cancel() {
    const turn = this.turn;
    if (!turn) return;
    turn.cancelled = true;
    turn.cancelling = false;
    if (turn.heldForSubagents || turn.subagents.size || turn.background.size) {
      this.end(
        turn,
        new HarnessError("request-cancelled", "Interrupted before delegated work settled."),
      );
      return;
    }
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
    const previous = this.inserted.get(response.messageId);
    const duplicate = previous !== undefined && previous.turn !== turn.id;
    submission.duplicate = turn.submissions.some(
      (entry) => entry !== submission && entry.messageId === response.messageId,
    );
    this.log("acp.prompt.acknowledged", {
      level: "info",
      steer: submission.steer,
      insertionObserved: previous?.observed ?? false,
      duplicate,
    });
    // A retry returns the old messageId and starts no new work (prompt-lifecycle,
    // "Retrying a prompt"). A resume snapshot is not that message's completion.
    if (duplicate) {
      if (submission.steer) {
        submission.duplicate = true;
        this.settle(turn, submission);
        return;
      }
      const outcome = previous.outcome;
      if (!outcome || turn.submissions.length > 1) {
        this.end(turn, this.uncertainReceipt());
        return;
      }
      if (Result.isFailure(outcome)) this.end(turn, outcome.failure);
      else this.complete(turn, { stopReason: outcome.success.stopReason, duplicate: true });
      return;
    }
    if (!previous) this.inserted.set(response.messageId, { turn: turn.id, observed: false });
    const lateSteer = submission.steer && !submission.idleAfterAck;
    if (lateSteer && turn.idle && turn.idleSequence === previous?.afterIdle) turn.idle = undefined;
    if (previous?.observed || submission.duplicate) {
      this.settle(turn, submission);
      return;
    }
    if (!turn.idle) {
      if (!this.resumed || !turn.keyed || submission.steer) {
        this.settle(turn, submission);
        return;
      }
      this.boundRetainedReceipt(turn);
      return;
    }
    this.log("acp.turn.waiting", {
      level: "info",
      reason: "insertion",
      deadlineMs: insertionGraceMs,
    });
    submission.timer = turn.deadline(insertionGraceMs, () => {
      this.log("acp.turn.wait-expired", { level: "warn", reason: "insertion" });
      // With a key, a receipt without a new insertion may refer to retained work
      // from another connection. Neither a receipt nor an idle snapshot proves it ran.
      if (this.resumed && turn.keyed && !submission.steer) {
        this.end(turn, this.uncertainReceipt());
        return;
      }
      this.settle(turn, submission);
    });
  }

  private uncertainReceipt() {
    return new HarnessError(
      "native-request",
      "The prompt was inserted, but its work outcome is unknown. It was not sent again.",
    );
  }

  private settle(turn: Turn, submission: Submission) {
    if (submission.settled) return;
    submission.settled = true;
    submission.timer?.interruptUnsafe();
    this.finish(turn);
  }

  private boundRetainedReceipt(turn: Turn) {
    if (!this.resumed || !turn.keyed || turn.active) return;
    const submission = turn.submissions[0];
    if (!submission.acked || submission.settled || submission.timer) return;
    submission.timer = turn.deadline(insertionGraceMs, () => {
      submission.timer = undefined;
      if (this.turn !== turn || turn.active) return;
      this.end(turn, this.uncertainReceipt());
    });
  }

  private finish(turn: Turn) {
    if (this.turn !== turn || !turn.idle || turn.cancelling) return;
    const delegated = turn.heldForSubagents || turn.subagents.size || turn.background.size;
    if ((turn.cancelled || turn.idle.stopReason === "cancelled") && delegated) {
      this.end(
        turn,
        new HarnessError("request-cancelled", "Interrupted before delegated work settled."),
      );
      return;
    }
    const pending = turn.submissions.filter((entry) => !entry.settled).length;
    if (pending) {
      this.log("acp.turn.waiting", { level: "info", reason: "submissions", pending });
      return;
    }
    // Cancellation with known delegated work retires above. Otherwise retain the native
    // idle result; the adapter classifies a host-requested interrupt as interrupted.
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
        const graceMs = turn.followUpPending ? followUpGraceMs : quietGraceMs;
        this.log("acp.turn.waiting", {
          level: "info",
          reason: "background-follow-up",
          deadlineMs: graceMs,
        });
        turn.quiet = turn.deadline(graceMs, () => {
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
    this.complete(turn, result);
  }

  private complete(turn: Turn, result: AcpPromptResult) {
    // Duplicate receipts return only the stop reason; usage belongs to the first completion.
    this.remember(turn, Result.succeed({ stopReason: result.stopReason }));
    this.clear();
    this.log("acp.turn.ended", { level: "info", stopReason: result.stopReason });
    Deferred.doneUnsafe(turn.done, Effect.succeed(result));
  }

  private end(turn: Turn, error: HarnessError) {
    if (this.turn !== turn) return;
    this.remember(turn, Result.fail(error));
    this.clear();
    this.log("acp.turn.failed", { level: "error", ...diagnosticError(error) });
    Deferred.doneUnsafe(turn.done, Effect.fail(error));
  }

  private remember(turn: Turn, outcome: Result.Result<AcpPromptResult, HarnessError>) {
    for (const submission of turn.submissions) {
      const message = submission.messageId && this.inserted.get(submission.messageId);
      if (message && message.turn === turn.id) message.outcome = outcome;
    }
  }

  private clear() {
    this.turn = undefined;
    this.ended();
  }
}

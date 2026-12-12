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
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "../connection/diagnostics.ts";
import type { AcpPromptResult, AcpSteerOutcome } from "../driver.ts";
import { stopResultV2 } from "./events.ts";
import {
  StateUpdate,
  BackgroundWork,
  type SubagentUpdate,
  type IdleStateUpdate,
  type PromptResponse,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { Deferred, Effect, Fiber } from "effect";
import { z } from "zod";

const { insertionGraceMs, quietGraceMs, subagentWaitMs } = runtimeLimits.acp;

function deadline(milliseconds: number, expire: () => void) {
  return Effect.runFork(Effect.sleep(milliseconds).pipe(Effect.andThen(Effect.sync(expire))));
}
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
  done: Deferred.Deferred<AcpPromptResult, Error>;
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

  async prompt(send: SendPrompt): Promise<AcpPromptResult> {
    if (this.turn) throw new HarnessError("turn-active", "A turn is already running.");
    const done = Deferred.makeUnsafe<AcpPromptResult, Error>();
    const turn: Turn = {
      active: this.state === "active",
      subagents: new Set(),
      heldForSubagents: false,
      cancelled: false,
      submissions: [],
      done,
    };
    this.turn = turn;
    this.log("acp.turn.started", { level: "info" });
    const submission = this.submit(turn, false);
    send().then(
      (response) => this.ack(turn, submission, response),
      (error) => this.end(turn, error),
    );
    return Effect.runPromise(Deferred.await(done));
  }

  async steer(send: SendPrompt): Promise<AcpSteerOutcome> {
    const turn = this.turn;
    if (!turn) return "promptRequired";
    const submission = this.submit(turn, true);
    try {
      const response = await send(submission.withdraw.signal);
      if (this.turn === turn) this.ack(turn, submission, response);
      return "injected";
    } catch (error) {
      if (this.turn === turn) this.settle(turn, submission);
      if (errorCode.safeParse(error).data?.code === cancelledCode) return "promptRequired";
      throw error;
    }
  }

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
    if (this.turn) this.end(this.turn, error);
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
    submission.timer = deadline(insertionGraceMs, () => {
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
        turn.childDeadline ??= deadline(subagentWaitMs, () => {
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
        turn.quiet = deadline(quietGraceMs, () => {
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
    this.clear(turn);
    this.log("acp.turn.ended", { level: "info", stopReason: result.stopReason });
    Deferred.doneUnsafe(turn.done, Effect.succeed(result));
  }

  private end(turn: Turn, error: Error) {
    if (this.turn !== turn) return;
    this.clear(turn);
    this.log("acp.turn.failed", { level: "error", ...diagnosticError(error) });
    Deferred.doneUnsafe(turn.done, Effect.fail(error));
  }

  private clear(turn: Turn) {
    this.turn = undefined;
    this.inserted.clear();
    turn.childDeadline?.interruptUnsafe();
    turn.quiet?.interruptUnsafe();
    for (const submission of turn.submissions) submission.timer?.interruptUnsafe();
    this.ended();
  }
}

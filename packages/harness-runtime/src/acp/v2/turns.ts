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
 * An idle ends foreground work only: it can list background subagents that still run
 * (prompt-lifecycle "Background work"; IdleStateUpdate.background, types.gen.d.ts:4035). The
 * turn stays open while a subagent is listed, so the follow-up work the agent starts when the
 * subagent finishes joins the turn. Once the list drops its last subagent, the turn waits
 * quietGraceMs for that follow-up before it ends. Other background work does not hold the turn.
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
  type BackgroundWork,
  type IdleStateUpdate,
  type PromptResponse,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { z } from "zod";

const { insertionGraceMs, quietGraceMs } = runtimeLimits.acp;
const cancelledCode = -32800;
const errorCode = z.object({ code: z.number() });

interface Submission {
  steer: boolean;
  acked: boolean;
  settled: boolean;
  messageId?: string;
  withdraw: AbortController;
  timer?: ReturnType<typeof setTimeout>;
}

interface Turn {
  active: boolean;
  idle?: IdleStateUpdate;
  /** Whether the latest idle lists a background subagent. */
  subagents: boolean;
  /** Whether a subagent was listed during the turn: its end may start a follow-up. */
  heldForSubagents: boolean;
  /** Whether session/cancel was sent during the turn. */
  cancelled: boolean;
  quiet?: ReturnType<typeof setTimeout>;
  submissions: Submission[];
  resolve(result: AcpPromptResult): void;
  reject(error: Error): void;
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
        turn.active = true;
        turn.idle = undefined;
        if (turn.quiet) {
          this.log("acp.turn.wait-cancelled", { level: "info", reason: "background-follow-up" });
          clearTimeout(turn.quiet);
          turn.quiet = undefined;
        }
        // The follow-up started: its own idle ends the turn without another grace period.
        if (!turn.subagents) turn.heldForSubagents = false;
      }
      return;
    }
    if (StateUpdate.isIdle(update)) {
      this.log("acp.turn.state", {
        level: "info",
        state: "idle",
        owned: !!turn,
        subagents: listsSubagent(update.background),
        stopReason: update.stopReason ?? "unknown",
      });
      this.state = "idle";
      if (!turn) return;
      turn.subagents = listsSubagent(update.background);
      if (turn.subagents) turn.heldForSubagents = true;
      // A repeated idle reports a new background list, not another completion: the turn keeps
      // the idle that ended its foreground work.
      if (!turn.active) {
        if (turn.idle) this.finish(turn);
        return;
      }
      turn.active = false;
      turn.idle = update;
      // A steer still held now would start a turn of its own: withdraw it.
      for (const submission of turn.submissions)
        if (submission.steer && !submission.acked) submission.withdraw.abort();
      this.finish(turn);
      return;
    }
    // unknown and future states are not idle (prompt-lifecycle "Session states").
    this.state = "unknown";
    this.log("acp.turn.state", { level: "warn", state: "unknown", owned: !!turn });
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
    const done = Promise.withResolvers<AcpPromptResult>();
    const turn: Turn = {
      active: this.state === "active",
      subagents: false,
      heldForSubagents: false,
      cancelled: false,
      submissions: [],
      resolve: done.resolve,
      reject: done.reject,
    };
    this.turn = turn;
    this.log("acp.turn.started", { level: "info" });
    const submission = this.submit(turn, false);
    send().then(
      (response) => this.ack(turn, submission, response),
      (error) => this.end(turn, error),
    );
    return done.promise;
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
    submission.timer = setTimeout(() => {
      this.log("acp.turn.wait-expired", { level: "warn", reason: "insertion" });
      this.settle(turn, submission);
    }, insertionGraceMs);
  }

  private settle(turn: Turn, submission: Submission) {
    if (submission.settled) return;
    submission.settled = true;
    clearTimeout(submission.timer);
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
      if (turn.subagents) {
        this.log("acp.turn.waiting", { level: "info", reason: "subagents" });
        return;
      }
      if (turn.heldForSubagents) {
        clearTimeout(turn.quiet);
        this.log("acp.turn.waiting", {
          level: "info",
          reason: "background-follow-up",
          deadlineMs: quietGraceMs,
        });
        turn.quiet = setTimeout(() => {
          this.log("acp.turn.wait-expired", { level: "info", reason: "background-follow-up" });
          // A steer sent during the wait is not settled yet: its settle calls finish again.
          if (turn.submissions.some((entry) => !entry.settled)) return;
          this.resolve(turn);
        }, quietGraceMs);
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
    turn.resolve(result);
  }

  private end(turn: Turn, error: Error) {
    if (this.turn !== turn) return;
    this.clear(turn);
    this.log("acp.turn.failed", { level: "error", ...diagnosticError(error) });
    turn.reject(error);
  }

  private clear(turn: Turn) {
    this.turn = undefined;
    this.inserted.clear();
    clearTimeout(turn.quiet);
    for (const submission of turn.submissions) clearTimeout(submission.timer);
    this.ended();
  }
}

/** A missing list means "not reported" (IdleStateUpdate.background): nothing holds the turn. */
function listsSubagent(background: BackgroundWork[] | null | undefined) {
  return (background ?? []).some((item) => item.type === "subagent");
}

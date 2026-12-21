import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import { nativeCall } from "../../native.ts";
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "../connection/diagnostics.ts";
import type { AcpPromptResult } from "../driver.ts";
import { requestError } from "../requests/request-errors.ts";
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { Deferred, Effect, FiberSet, type Fiber } from "effect";

const { quietGraceMs, followUpGraceMs, subagentWaitMs } = runtimeLimits.acp;

interface Turn {
  deadline(milliseconds: number, expire: () => void): Fiber.Fiber<void>;
  done: Deferred.Deferred<AcpPromptResult, HarnessError>;
  subagents: Set<string>;
  foregroundTools: Set<string>;
  tools: Set<string>;
  heldForSubagents: boolean;
  awaitFollowUp: boolean;
  cancelled: boolean;
  cancelling?: boolean;
  result?: AcpPromptResult;
  quiet?: Fiber.Fiber<void>;
  childDeadline?: Fiber.Fiber<void>;
}

/**
 * v1 prompt responses end foreground work, not exposed child work. Child association
 * patches mirror whole state snapshots (dist/v1/unstable/schema/types.gen.d.ts:4501-4517).
 * v1 has no parent state_update: after children finish, wait for quiet parent traffic.
 */
export class SessionTurnsV1 {
  private readonly log;
  private turn: Turn | undefined;

  constructor(log?: AcpDiagnosticLog) {
    this.log = diagnosticLog(log);
  }

  onUpdate(update: SessionUpdate) {
    const turn = this.turn;
    if (!turn) return;
    if (update.sessionUpdate === "subagent_update") {
      const state = update.state?.state;
      if (state === "running" || state === "requires_action")
        this.onSubagent(update.sessionId, "running");
      else if (state === "idle") this.onSubagent(update.sessionId, "idle");
      // Omission keeps the patch's state; null/unknown do not establish completion.
      return;
    }
    if (!turn.result) {
      if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update")
        turn.foregroundTools.add(update.toolCallId);
      return;
    }
    if (!turn.heldForSubagents) return;
    switch (update.sessionUpdate) {
      case "tool_call":
      case "tool_call_update":
        // ToolCall.status is optional (types.gen.d.ts:3426); a new call starts pending.
        // A status-less patch does not reopen a call, and foreground calls already ended
        // with the prompt response even if their last reported status was still pending.
        if (update.status === "completed" || update.status === "failed")
          turn.tools.delete(update.toolCallId);
        else if (
          !turn.foregroundTools.has(update.toolCallId) &&
          (update.sessionUpdate === "tool_call" ||
            update.status === "pending" ||
            update.status === "in_progress")
        )
          turn.tools.add(update.toolCallId);
        break;
      case "agent_message_chunk":
      case "agent_thought_chunk":
      case "compaction_summary_chunk":
      case "compaction_update":
      case "session_message":
      case "session_message_chunk":
      case "plan":
      case "plan_update":
      case "plan_removed":
        break;
      case "user_message_chunk":
      case "available_commands_update":
      case "current_mode_update":
      case "config_option_update":
      case "session_info_update":
      case "session_rewound":
      case "usage_update":
      case "notice":
      case "prompt_suggestions_update":
      case "cursor_update":
        return;
    }
    turn.quiet?.interruptUnsafe();
    turn.quiet = undefined;
    this.finish(turn);
  }

  onSubagent(sessionId: string, state: "running" | "idle") {
    const turn = this.turn;
    if (!turn) return;
    if (state === "running") {
      turn.subagents.add(sessionId);
      turn.heldForSubagents = true;
    } else turn.subagents.delete(sessionId);
    this.finish(turn);
  }

  runPrompt(send: (signal: AbortSignal) => Promise<AcpPromptResult>, awaitFollowUp = false) {
    return Effect.gen({ self: this }, function* () {
      if (this.turn)
        return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      const done = yield* Deferred.make<AcpPromptResult, HarnessError>();
      const tasks = yield* FiberSet.make();
      const fork = yield* FiberSet.runtime(tasks)();
      const turn: Turn = {
        deadline: (milliseconds, expire) =>
          fork(Effect.sleep(milliseconds).pipe(Effect.andThen(Effect.sync(expire)))),
        done,
        subagents: new Set(),
        foregroundTools: new Set(),
        tools: new Set(),
        heldForSubagents: false,
        awaitFollowUp,
        cancelled: false,
      };
      this.turn = turn;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (this.turn === turn) this.turn = undefined;
        }),
      );
      this.log("acp.turn.started", { level: "info" });
      fork(
        nativeCall(send).pipe(
          Effect.match({
            onSuccess: (result) => {
              if (this.turn !== turn) return;
              turn.result = result;
              this.finish(turn);
            },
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
    if (turn.heldForSubagents) {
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

  private finish(turn: Turn) {
    if (this.turn !== turn || !turn.result || turn.cancelling) return;
    if ((turn.cancelled || turn.result.stopReason === "cancelled") && turn.heldForSubagents) {
      this.end(
        turn,
        new HarnessError("request-cancelled", "Interrupted before delegated work settled."),
      );
      return;
    }
    if (!turn.cancelled && turn.result.stopReason === "end_turn" && turn.heldForSubagents) {
      // Bound the entire background/follow-up wait, including continuous parent traffic.
      turn.childDeadline ??= turn.deadline(subagentWaitMs, () => {
        this.log("acp.turn.wait-expired", { level: "warn", reason: "subagents" });
        this.end(turn, new HarnessError("timeout", "Timed out waiting for subagents to finish."));
      });
      if (turn.subagents.size || turn.tools.size) {
        turn.quiet?.interruptUnsafe();
        turn.quiet = undefined;
        this.log("acp.turn.waiting", { level: "info", reason: "subagents" });
        return;
      }
      if (turn.quiet) return;
      // v1 cannot signal that the parent is generating its next response.
      // Keep the longer window across tool gaps until the bounded child deadline.
      const graceMs = turn.awaitFollowUp ? followUpGraceMs : quietGraceMs;
      this.log("acp.turn.waiting", {
        level: "info",
        reason: "background-follow-up",
        deadlineMs: graceMs,
      });
      turn.quiet = turn.deadline(graceMs, () => this.resolve(turn));
      return;
    }
    this.resolve(turn);
  }

  private resolve(turn: Turn) {
    if (this.turn !== turn || !turn.result) return;
    this.turn = undefined;
    const result = turn.cancelled ? { ...turn.result, stopReason: "cancelled" } : turn.result;
    this.log("acp.turn.ended", { level: "info", stopReason: result.stopReason });
    Deferred.doneUnsafe(turn.done, Effect.succeed(result));
  }

  private end(turn: Turn, error: HarnessError) {
    if (this.turn !== turn) return;
    this.turn = undefined;
    this.log("acp.turn.failed", { level: "error", ...diagnosticError(error) });
    Deferred.doneUnsafe(turn.done, Effect.fail(error));
  }
}

import type { Usage } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import { NativeLifecycleError, nativeCall } from "../../native.ts";
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "../connection/diagnostics.ts";
import type { AcpPromptResult, AcpSteerOutcome } from "../driver.ts";
import { requestError } from "../requests/request-errors.ts";
import { AntigravityChildWork } from "./antigravity-children.ts";
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { Deferred, Effect, FiberSet, type Fiber } from "effect";

const { quietGraceMs, subagentWaitMs } = runtimeLimits.acp;

type SendPrompt = (signal: AbortSignal) => Promise<AcpPromptResult>;

interface SteerReceipt {
  done: Deferred.Deferred<AcpSteerOutcome, NativeLifecycleError>;
  sent: boolean;
}

interface PromptSteering {
  started: Deferred.Deferred<boolean>;
  pending: Set<SteerReceipt>;
  submissions: Map<string, SteerReceipt>;
  latest?: { order: number; result: AcpPromptResult };
  sequence: number;
  tokens: Usage;
  deadline?: Fiber.Fiber<void>;
}

const tokenFields = [
  "totalTokens",
  "inputTokens",
  "outputTokens",
  "cachedInputTokens",
  "cachedWriteTokens",
  "reasoningTokens",
] as const;

function addTokens(total: Usage, usage: Usage | undefined) {
  for (const key of tokenFields) {
    const value = usage?.[key];
    if (value !== undefined) total[key] = (total[key] ?? 0) + value;
  }
}

interface Turn {
  run(effect: Effect.Effect<void>): Fiber.Fiber<void>;
  deadline(milliseconds: number, expire: () => void): Fiber.Fiber<void>;
  done: Deferred.Deferred<AcpPromptResult, HarnessError>;
  subagents: Set<string>;
  foregroundTools: Set<string>;
  tools: Set<string>;
  heldForSubagents: boolean;
  cancelled: boolean;
  cancelling?: boolean;
  result?: AcpPromptResult;
  quiet?: Fiber.Fiber<void>;
  childDeadline?: Fiber.Fiber<void>;
  steering?: PromptSteering;
  children?: AntigravityChildWork;
}

function hasBackgroundWork(turn: Turn) {
  return turn.subagents.size || turn.tools.size || turn.children?.active;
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
    const managed = turn.children?.onUpdate(update);
    if (
      turn.steering &&
      managed !== "forwarded" &&
      (update.sessionUpdate === "agent_message_chunk" ||
        update.sessionUpdate === "agent_thought_chunk" ||
        update.sessionUpdate === "tool_call")
    )
      Deferred.doneUnsafe(turn.steering.started, Effect.succeed(true));
    if (update.sessionUpdate === "subagent_update") {
      const state = update.state?.state;
      if (state === "running" || state === "requires_action")
        this.onSubagent(update.sessionId, "running");
      else if (state === "idle") this.onSubagent(update.sessionId, "idle");
      // Omission keeps the patch's state; null/unknown do not establish completion.
      return;
    }
    if (managed) {
      turn.quiet?.interruptUnsafe();
      turn.quiet = undefined;
      this.finish(turn);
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

  runPrompt(send: SendPrompt, steersWithPrompt = false, antigravityRoot?: string) {
    return Effect.gen({ self: this }, function* () {
      if (this.turn)
        return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      const done = yield* Deferred.make<AcpPromptResult, HarnessError>();
      const tasks = yield* FiberSet.make();
      const fork = yield* FiberSet.runtime(tasks)();
      const turn: Turn = {
        run: fork,
        deadline: (milliseconds, expire) =>
          fork(Effect.sleep(milliseconds).pipe(Effect.andThen(Effect.sync(expire)))),
        done,
        subagents: new Set(),
        foregroundTools: new Set(),
        tools: new Set(),
        heldForSubagents: false,
        cancelled: false,
      };
      if (antigravityRoot) turn.children = new AntigravityChildWork(antigravityRoot);
      if (steersWithPrompt)
        turn.steering = {
          started: Deferred.makeUnsafe(),
          pending: new Set(),
          submissions: new Map<string, SteerReceipt>(),
          sequence: 0,
          tokens: {},
        };
      this.turn = turn;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (this.turn === turn) this.clear(turn);
        }),
      );
      this.log("acp.turn.started", { level: "info" });
      fork(
        nativeCall(send).pipe(
          Effect.match({
            onSuccess: (result) => {
              if (this.turn !== turn) return;
              turn.result = result;
              if (turn.steering) {
                addTokens(turn.steering.tokens, result.usage);
                Deferred.doneUnsafe(turn.steering.started, Effect.succeed(true));
              }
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

  readonly steer = Effect.fnUntraced(
    { self: this },
    function* (
      send: SendPrompt,
      submissionId?: string,
    ): Effect.fn.Return<AcpSteerOutcome, NativeLifecycleError> {
      const turn = this.turn;
      const steering = turn?.steering;
      if (!turn || !steering) return "promptRequired";
      // Agy can process concurrent prompts out of order until it starts the first.
      const started = yield* Deferred.await(steering.started);
      if (!started || this.turn !== turn || turn.cancelled) return "promptRequired";
      const previous = submissionId && steering.submissions.get(submissionId);
      if (previous) return yield* Deferred.await(previous.done);
      if (turn.result && !steering.pending.size && !hasBackgroundWork(turn))
        return "promptRequired";

      const receipt: SteerReceipt = { done: Deferred.makeUnsafe(), sent: false };
      if (submissionId) steering.submissions.set(submissionId, receipt);
      const order = ++steering.sequence;
      steering.pending.add(receipt);
      turn.quiet?.interruptUnsafe();
      turn.quiet = undefined;
      steering.deadline ??= turn.deadline(subagentWaitMs, () =>
        this.end(
          turn,
          new HarnessError("timeout", "Timed out waiting for a steer prompt to settle."),
        ),
      );
      turn.run(
        nativeCall(async (signal) => {
          if (this.turn !== turn || turn.cancelled) return;
          receipt.sent = true;
          return send(signal);
        }).pipe(
          Effect.match({
            onSuccess: (result) => {
              if (this.turn !== turn) return;
              if (result) {
                addTokens(steering.tokens, result.usage);
                if (
                  result.stopReason !== "cancelled" &&
                  (!steering.latest || order > steering.latest.order)
                )
                  steering.latest = { order, result };
              }
              let outcome: AcpSteerOutcome = "promptRequired";
              if (result) outcome = result.stopReason === "end_turn" ? "injected" : "unconfirmed";
              Deferred.doneUnsafe(receipt.done, Effect.succeed(outcome));
              this.steerSettled(turn, steering, receipt);
            },
            onFailure: (error) => {
              if (this.turn !== turn) return;
              Deferred.doneUnsafe(receipt.done, Effect.fail(error));
              this.steerSettled(turn, steering, receipt);
            },
          }),
        ),
      );
      return yield* Deferred.await(receipt.done);
    },
  );

  private steerSettled(turn: Turn, steering: PromptSteering, receipt: SteerReceipt) {
    steering.pending.delete(receipt);
    if (!steering.pending.size) {
      steering.deadline?.interruptUnsafe();
      steering.deadline = undefined;
    }
    this.finish(turn);
  }

  beginCancel() {
    if (!this.turn) return;
    this.turn.cancelled = true;
    this.turn.cancelling = true;
    const steering = this.turn.steering;
    if (steering) Deferred.doneUnsafe(steering.started, Effect.succeed(false));
    this.turn.quiet?.interruptUnsafe();
    this.turn.quiet = undefined;
  }

  cancel() {
    const turn = this.turn;
    if (!turn) return;
    turn.cancelled = true;
    turn.cancelling = false;
    if (turn.heldForSubagents || turn.children?.expectsFollowUp) {
      this.end(
        turn,
        new HarnessError("request-cancelled", "Interrupted before delegated work settled."),
      );
      return;
    }
    if (turn.steering?.pending.size) {
      this.end(turn, new HarnessError("request-cancelled", "Interrupted before steering settled."));
      return;
    }
    this.finish(turn);
  }

  fail(error: Error) {
    if (this.turn) this.end(this.turn, requestError(error, error.message));
  }

  private finish(turn: Turn) {
    if (turn.result && turn.children?.expectsFollowUp) turn.heldForSubagents = true;
    if (this.turn !== turn || !turn.result) return;
    if (turn.cancelling || turn.steering?.pending.size) return;
    const stopReason = this.stopReason(turn, turn.result);
    if (stopReason === "cancelled" && turn.heldForSubagents) {
      this.end(
        turn,
        new HarnessError("request-cancelled", "Interrupted before delegated work settled."),
      );
      return;
    }
    if (stopReason === "end_turn" && turn.heldForSubagents) {
      // Bound the entire background/follow-up wait, including continuous parent traffic.
      turn.childDeadline ??= turn.deadline(subagentWaitMs, () => {
        this.log("acp.turn.wait-expired", { level: "warn", reason: "subagents" });
        this.end(turn, new HarnessError("timeout", "Timed out waiting for subagents to finish."));
      });
      if (hasBackgroundWork(turn)) {
        turn.quiet?.interruptUnsafe();
        turn.quiet = undefined;
        this.log("acp.turn.waiting", { level: "info", reason: "subagents" });
        return;
      }
      if (turn.quiet) return;
      this.log("acp.turn.waiting", {
        level: "info",
        reason: "background-follow-up",
        deadlineMs: quietGraceMs,
      });
      turn.quiet = turn.deadline(quietGraceMs, () => this.resolve(turn));
      return;
    }
    this.resolve(turn);
  }

  private resolve(turn: Turn) {
    if (this.turn !== turn || !turn.result) return;
    this.clear(turn);
    const steering = turn.steering;
    const result = { ...turn.result, stopReason: this.stopReason(turn, turn.result) };
    if (steering?.sequence && Object.keys(steering.tokens).length)
      result.usage = { ...result.usage, ...steering.latest?.result.usage, ...steering.tokens };
    this.log("acp.turn.ended", { level: "info", stopReason: result.stopReason });
    Deferred.doneUnsafe(turn.done, Effect.succeed(result));
  }

  private stopReason(turn: Turn, primary: AcpPromptResult) {
    if (turn.cancelled || primary.stopReason === "cancelled") return "cancelled";
    return turn.steering?.latest?.result.stopReason ?? primary.stopReason;
  }

  private end(turn: Turn, error: HarnessError) {
    if (this.turn !== turn) return;
    this.clear(turn);
    this.log("acp.turn.failed", { level: "error", ...diagnosticError(error) });
    Deferred.doneUnsafe(turn.done, Effect.fail(error));
  }

  private clear(turn: Turn) {
    this.turn = undefined;
    const steering = turn.steering;
    if (!steering) return;
    Deferred.doneUnsafe(steering.started, Effect.succeed(false));
    for (const receipt of steering.pending)
      Deferred.doneUnsafe(
        receipt.done,
        Effect.succeed(receipt.sent ? "unconfirmed" : "promptRequired"),
      );
  }
}

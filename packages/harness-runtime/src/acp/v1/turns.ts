import type { Usage } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import { type NativeLifecycleError, nativeCall } from "../../native.ts";
import {
  cancelTimer,
  delegatedCancelError,
  DriverTurns,
  type DriverTurn,
} from "../driver-turns.ts";
import type { AcpPromptResult, AcpSteerOutcome } from "../driver.ts";
import type { ChildWorkV1 } from "./peer-strategy.ts";
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { Deferred, Effect, type Fiber } from "effect";

const { subagentWaitMs } = runtimeLimits.acp;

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
  // Keep native rows separate: merging partial rows can invent a priceable breakdown.
  if (usage?.modelUsage?.length) (total.modelUsage ??= []).push(...usage.modelUsage);
}

interface Turn extends DriverTurn {
  foregroundTools: Set<string>;
  tools: Set<string>;
  result?: AcpPromptResult;
  steering?: PromptSteering;
  children?: ChildWorkV1;
}

function hasBackgroundWork(turn: Turn) {
  return turn.subagents.size || turn.tools.size || turn.children?.active;
}

/**
 * v1 prompt responses end foreground work, not exposed child work. Child association
 * patches mirror whole state snapshots (dist/v1/unstable/schema/types.gen.d.ts:4501-4517).
 * v1 has no parent state_update: after children finish, wait for quiet parent traffic.
 */
export class SessionTurnsV1 extends DriverTurns<Turn> {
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
      turn.quiet = cancelTimer(turn.quiet);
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
    turn.quiet = cancelTimer(turn.quiet);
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

  runPrompt(
    send: SendPrompt,
    steersWithPrompt = false,
    createChildWork?: () => ChildWorkV1 | undefined,
    awaitFollowUp = false,
  ) {
    return this.run(
      send,
      awaitFollowUp,
      (scope) => {
        const turn: Turn = {
          ...scope,
          foregroundTools: new Set(),
          tools: new Set(),
        };
        if (createChildWork) turn.children = createChildWork();
        if (steersWithPrompt)
          turn.steering = {
            started: Deferred.makeUnsafe(),
            pending: new Set(),
            submissions: new Map<string, SteerReceipt>(),
            sequence: 0,
            tokens: {},
          };
        return turn;
      },
      (turn, result) => {
        if (this.turn !== turn) return;
        turn.result = result;
        if (turn.steering) {
          addTokens(turn.steering.tokens, result.usage);
          Deferred.doneUnsafe(turn.steering.started, Effect.succeed(true));
        }
        this.finish(turn);
      },
    );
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
      turn.quiet = cancelTimer(turn.quiet);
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

  // oxlint-disable-next-line no-unused-private-class-members -- Called by an Effect generator bound with self: this.
  private steerSettled(turn: Turn, steering: PromptSteering, receipt: SteerReceipt) {
    steering.pending.delete(receipt);
    if (!steering.pending.size) steering.deadline = cancelTimer(steering.deadline);
    this.finish(turn);
  }

  override beginCancel() {
    super.beginCancel();
    const steering = this.turn?.steering;
    if (steering) Deferred.doneUnsafe(steering.started, Effect.succeed(false));
  }

  cancel() {
    const turn = this.turn;
    if (!turn) return;
    turn.cancelled = true;
    turn.cancelling = false;
    if (turn.heldForSubagents || turn.children?.expectsFollowUp) {
      this.end(turn, delegatedCancelError());
      return;
    }
    if (turn.steering?.pending.size) {
      this.end(turn, new HarnessError("request-cancelled", "Interrupted before steering settled."));
      return;
    }
    this.finish(turn);
  }

  private finish(turn: Turn) {
    if (turn.result && turn.children?.expectsFollowUp) turn.heldForSubagents = true;
    if (this.turn !== turn || !turn.result) return;
    if (turn.cancelling || turn.steering?.pending.size) return;
    const stopReason = this.stopReason(turn, turn.result);
    if (stopReason === "cancelled" && turn.heldForSubagents) {
      this.end(turn, delegatedCancelError());
      return;
    }
    if (stopReason === "end_turn" && turn.heldForSubagents) {
      if (hasBackgroundWork(turn)) return this.waitForChildren(turn);
      // Bound the entire background/follow-up wait, including continuous parent traffic.
      this.boundChildren(turn);
      return this.waitForFollowUp(turn, turn.awaitFollowUp, () => this.resolve(turn));
    }
    this.resolve(turn);
  }

  private resolve(turn: Turn) {
    if (this.turn !== turn || !turn.result) return;
    const steering = turn.steering;
    const result = { ...turn.result, stopReason: this.stopReason(turn, turn.result) };
    if (steering?.sequence && Object.keys(steering.tokens).length) {
      result.usage = { ...result.usage, ...steering.latest?.result.usage, ...steering.tokens };
      const models = new Set(result.usage.modelUsage?.map((entry) => entry.model));
      if (models.size === 1) result.usage.model = result.usage.modelUsage![0]!.model;
      else if (models.size > 1) delete result.usage.model;
    }
    this.complete(turn, result);
  }

  private stopReason(turn: Turn, primary: AcpPromptResult) {
    if (turn.cancelled || primary.stopReason === "cancelled") return "cancelled";
    return turn.steering?.latest?.result.stopReason ?? primary.stopReason;
  }

  protected onClear(turn: Turn) {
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

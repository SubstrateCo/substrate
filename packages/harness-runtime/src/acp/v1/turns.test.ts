import { runtimeLimits } from "../../limits.ts";
import { SessionTurnsV1 } from "./turns.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";

const { quietGraceMs, subagentWaitMs } = runtimeLimits.acp;

test("v1 retains an unanswered parent through delayed first output and a later publish", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const done = yield* turns
        .runPrompt(async () => ({ stopReason: "end_turn" }), true)
        .pipe(Effect.forkChild({ startImmediately: true }));
      turns.onSubagent("child", "running");
      yield* Effect.yieldNow;
      turns.onSubagent("child", "idle");
      yield* TestClock.adjust(2700);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({ sessionUpdate: "tool_call", toolCallId: "read", title: "Read" });
      turns.onUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "read",
        status: "completed",
      });
      yield* TestClock.adjust(28_000);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({ sessionUpdate: "tool_call", toolCallId: "publish", title: "Publish" });
      yield* TestClock.adjust(runtimeLimits.acp.followUpGraceMs);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "publish",
        status: "completed",
      });
      yield* TestClock.adjust(runtimeLimits.acp.followUpGraceMs);
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("v1 waits for every child and the parent's final tool before settling", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const done = yield* turns
        .runPrompt(async () => ({ stopReason: "end_turn" }))
        .pipe(Effect.forkChild({ startImmediately: true }));
      for (const sessionId of ["one", "two"])
        turns.onUpdate({
          sessionUpdate: "subagent_update",
          sessionId,
          state: { state: "running" },
        });
      yield* Effect.yieldNow;
      turns.onUpdate({
        sessionUpdate: "subagent_update",
        sessionId: "one",
        state: { state: "idle" },
      });
      turns.onUpdate({ sessionUpdate: "subagent_update", sessionId: "two", state: null });
      yield* TestClock.adjust(quietGraceMs + 1);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({
        sessionUpdate: "subagent_update",
        sessionId: "two",
        state: { state: "idle" },
      });
      turns.onUpdate({ sessionUpdate: "tool_call", toolCallId: "publish", title: "Post report" });
      yield* TestClock.adjust(quietGraceMs + 1);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "publish",
        status: "completed",
      });
      yield* TestClock.adjust(quietGraceMs);
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("a missing child completion times out and does not hold the next prompt", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const done = yield* turns
        .runPrompt(async () => ({ stopReason: "end_turn" }))
        .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
      turns.onUpdate({
        sessionUpdate: "subagent_update",
        sessionId: "child",
        state: { state: "running" },
      });
      yield* Effect.yieldNow;
      yield* TestClock.adjust(subagentWaitMs + 1);
      const result = yield* Fiber.join(done);
      expect(Result.isFailure(result) && result.failure.code).toBe("timeout");
      expect(yield* turns.runPrompt(async () => ({ stopReason: "end_turn" }))).toEqual({
        stopReason: "end_turn",
      });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

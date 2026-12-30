import { AntigravityChildWork } from "../../adapters/antigravity/children.ts";
import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import { SessionTurnsV1 } from "./turns.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";

const { quietGraceMs, followUpGraceMs, subagentWaitMs } = runtimeLimits.acp;

test("v1 retains a delegated parent through delayed output and gaps between follow-up tools", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const done = yield* turns
        .runPrompt(async () => ({ stopReason: "end_turn" }), false, undefined, true)
        .pipe(Effect.forkChild({ startImmediately: true }));
      turns.onSubagent("child", "running");
      yield* Effect.yieldNow;
      turns.onSubagent("child", "idle");
      yield* TestClock.adjust(quietGraceMs + 700);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({ sessionUpdate: "tool_call", toolCallId: "read", title: "Read" });
      turns.onUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "read",
        status: "completed",
      });
      yield* TestClock.adjust(followUpGraceMs - 2_000);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({ sessionUpdate: "tool_call", toolCallId: "publish", title: "Publish" });
      yield* TestClock.adjust(followUpGraceMs);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "publish",
        status: "completed",
      });
      yield* TestClock.adjust(followUpGraceMs - 1);
      expect(done.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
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

test("v1 bounds continuous parent follow-up traffic by the original delegated deadline", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const done = yield* turns
        .runPrompt(async () => ({ stopReason: "end_turn" }), false, undefined, true)
        .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
      turns.onSubagent("child", "running");
      yield* Effect.yieldNow;
      turns.onSubagent("child", "idle");
      for (let elapsed = 0; elapsed < subagentWaitMs; elapsed += followUpGraceMs / 2) {
        expect(done.pollUnsafe()).toBeUndefined();
        turns.onUpdate({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Working" },
        });
        yield* TestClock.adjust(followUpGraceMs / 2);
      }
      const result = yield* Fiber.join(done);
      expect(Result.isFailure(result) && result.failure.code).toBe("timeout");
      expect(yield* turns.runPrompt(async () => ({ stopReason: "end_turn" }))).toEqual({
        stopReason: "end_turn",
      });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("v1 cancellation ends the extended parent follow-up wait", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const done = yield* turns
        .runPrompt(async () => ({ stopReason: "end_turn" }), false, undefined, true)
        .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
      turns.onSubagent("child", "running");
      yield* Effect.yieldNow;
      turns.onSubagent("child", "idle");
      yield* TestClock.adjust(quietGraceMs + 1);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.beginCancel();
      turns.cancel();
      const result = yield* Fiber.join(done);
      expect(Result.isFailure(result) && result.failure.code).toBe("request-cancelled");
      expect(yield* turns.runPrompt(async () => ({ stopReason: "end_turn" }))).toEqual({
        stopReason: "end_turn",
      });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("Antigravity keeps the turn open for a forwarded tool and the parent's follow-up", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const done = yield* turns
        .runPrompt(
          async () => ({ stopReason: "end_turn" }),
          true,
          () => new AntigravityChildWork("root"),
        )
        .pipe(Effect.forkChild({ startImmediately: true }));
      const toolCallId = "0d65d125-5783-4664-bdd7-442f9752b990:tool";
      turns.onUpdate({
        sessionUpdate: "tool_call",
        toolCallId,
        title: "Read",
        status: "in_progress",
      });
      yield* TestClock.adjust(quietGraceMs + 1);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onUpdate({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
      yield* TestClock.adjust(quietGraceMs - 1);
      turns.onUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Done" },
      });
      yield* TestClock.adjust(1);
      expect(done.pollUnsafe()).toBeUndefined();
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

test("a steer queued before foreground activity is withdrawn if the primary prompt ends", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const primary = Promise.withResolvers<{ stopReason: string }>();
      const turn = yield* turns
        .runPrompt(() => primary.promise, true)
        .pipe(Effect.forkChild({ startImmediately: true }));
      let dispatched = false;
      const steer = yield* turns
        .steer(async () => {
          dispatched = true;
          return { stopReason: "end_turn" };
        })
        .pipe(Effect.forkChild({ startImmediately: true }));
      expect(dispatched).toBe(false);
      primary.resolve({ stopReason: "end_turn" });
      expect(yield* Fiber.join(turn)).toEqual({ stopReason: "end_turn" });
      expect(yield* Fiber.join(steer)).toBe("promptRequired");
      expect(dispatched).toBe(false);
    }),
  ));

test("the primary response cannot finish a turn with a steer still on the wire", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const primary = Promise.withResolvers<{ stopReason: string }>();
      const turn = yield* turns
        .runPrompt(() => primary.promise, true)
        .pipe(Effect.forkChild({ startImmediately: true }));
      turns.onUpdate({
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Working" },
      });
      const dispatched = Promise.withResolvers<void>();
      const reply = Promise.withResolvers<{ stopReason: string }>();
      const steer = yield* turns
        .steer(() => {
          dispatched.resolve();
          return reply.promise;
        })
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* Effect.promise(() => dispatched.promise);
      primary.resolve({ stopReason: "end_turn" });
      yield* Effect.yieldNow;
      expect(turn.pollUnsafe()).toBeUndefined();
      expect(steer.pollUnsafe()).toBeUndefined();
      reply.resolve({ stopReason: "max_tokens" });
      expect(yield* Fiber.join(steer)).toBe("unconfirmed");
      expect(yield* Fiber.join(turn)).toEqual({ stopReason: "max_tokens" });
    }),
  ));

test("losing the connection aborts both requests and leaves the sent steer unconfirmed", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurnsV1();
      const primary = Promise.withResolvers<AbortSignal>();
      const turn = yield* turns
        .runPrompt((signal) => {
          primary.resolve(signal);
          return new Promise(() => {});
        }, true)
        .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
      turns.onUpdate({
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Working" },
      });
      const dispatched = Promise.withResolvers<AbortSignal>();
      const steer = yield* turns
        .steer((signal) => {
          dispatched.resolve(signal);
          return new Promise(() => {});
        })
        .pipe(Effect.forkChild({ startImmediately: true }));
      const primarySignal = yield* Effect.promise(() => primary.promise);
      const steerSignal = yield* Effect.promise(() => dispatched.promise);
      turns.fail(new HarnessError("disconnected", "Lost connection."));
      expect(yield* Fiber.join(steer)).toBe("unconfirmed");
      const result = yield* Fiber.join(turn);
      expect(Result.isFailure(result) && result.failure.code).toBe("disconnected");
      expect(primarySignal.aborted).toBe(true);
      expect(steerSignal.aborted).toBe(true);
    }),
  ));

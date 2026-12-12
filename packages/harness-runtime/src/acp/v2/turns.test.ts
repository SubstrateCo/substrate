import { runtimeLimits } from "../../limits.ts";
import { SessionTurns } from "./turns.ts";
import type { PromptResponse } from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { expect, test } from "bun:test";
import { Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";
import { rejects } from "node:assert/strict";

const { quietGraceMs } = runtimeLimits.acp;

test("an auth rejection is recoverable and releases the failed turn for retry", async () => {
  const turns = new SessionTurns(() => {});
  const failure = await Effect.runPromise(
    Effect.result(
      turns.runPrompt(async () => {
        throw Object.assign(new Error("login required"), { code: -32000 });
      }),
    ),
  );
  if (Result.isSuccess(failure)) throw new Error("Expected sign-in to be required");
  expect(failure.failure.code).toBe("native-auth-required");
  const retry = Effect.runPromise(turns.runPrompt(async () => ({ messageId: "retry" })));
  turns.onUserMessage("retry");
  turns.onState({ state: "running" });
  turns.onState({ state: "idle", stopReason: "end_turn" });
  expect(await retry).toEqual({ stopReason: "end_turn" });
});

test("connection loss before a cancelled turn processes its acknowledgement ends it once", async () => {
  let endings = 0;
  const turns = new SessionTurns(() => endings++);
  const ack = Promise.withResolvers<PromptResponse>();
  const done = Effect.runPromise(turns.runPrompt(() => ack.promise));
  turns.onUserMessage("first");
  turns.onState({ state: "running" });
  turns.cancel();
  turns.onState({ state: "idle", stopReason: "cancelled" });
  expect(endings).toBe(0);
  ack.resolve({ messageId: "first" });
  turns.fail(new Error("connection lost"));
  await rejects(done, /connection lost/);
  expect(endings).toBe(1);
});

test.each(["connection loss", "forced interruption"])(
  "%s aborts outstanding prompt and steering requests",
  async (reason) => {
    const turns = new SessionTurns(() => {});
    let signal: AbortSignal | undefined;
    const controller = new AbortController();
    const done = Effect.runPromise(
      turns.runPrompt((pending) => {
        signal = pending;
        return new Promise(() => {});
      }),
      { signal: controller.signal },
    );
    let steerSignal: AbortSignal | undefined;
    const steered = Effect.runPromise(
      turns.steer((pending) => {
        steerSignal = pending;
        return new Promise(() => {});
      }),
    );
    if (reason === "connection loss") {
      turns.fail(new Error("connection lost"));
      await Promise.all([rejects(done, /connection lost/), rejects(steered)]);
    } else {
      controller.abort();
      await Promise.all([rejects(done), rejects(steered)]);
    }
    expect(signal?.aborted).toBe(true);
    expect(steerSignal?.aborted).toBe(true);
  },
);

const startPrompt = Effect.fnUntraced(function* (turns: SessionTurns) {
  const done = yield* turns
    .runPrompt(async () => ({ messageId: "u1" }))
    .pipe(Effect.forkChild({ startImmediately: true }));
  turns.onUserMessage("u1");
  yield* Effect.yieldNow;
  return done;
});

test("mirrored child activity cancels a pending finish until the last child is quiet", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let ended = false;
      const turns = new SessionTurns(() => (ended = true));
      const done = yield* startPrompt(turns);
      turns.onState({ state: "running" });
      turns.onSubagent({ sessionId: "one", state: { state: "running" } });
      turns.onState({ state: "idle", stopReason: "end_turn" });
      expect(ended).toBe(false);
      turns.onSubagent({ sessionId: "one", state: { state: "idle", background: [] } });
      turns.onSubagent({ sessionId: "two", state: { state: "running" } });
      turns.onSubagent({ sessionId: "one", state: { state: "idle", background: [] } });
      turns.onSubagent({ sessionId: "two", state: null });
      yield* TestClock.adjust(quietGraceMs + 100);
      expect(ended).toBe(false);
      turns.onSubagent({ sessionId: "two", state: { state: "idle", background: [] } });
      yield* TestClock.adjust(quietGraceMs);
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("missing background reports cannot release a turn with outstanding children", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurns(() => {});
      const done = yield* startPrompt(turns);
      turns.onState({ state: "running", background: [{ type: "subagent", sessionId: "one" }] });
      turns.onState({ state: "idle", stopReason: "end_turn" });
      turns.onState({ state: "idle", background: null });
      yield* TestClock.adjust(quietGraceMs + 100);
      turns.onState({ state: "running", background: [] });
      turns.onState({ state: "idle", stopReason: "max_tokens", background: [] });
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "max_tokens" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("a steer sent during the follow-up wait keeps the turn open until the steer settles", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let ended = false;
      const turns = new SessionTurns(() => (ended = true));
      const done = yield* startPrompt(turns);
      turns.onState({ state: "running" });
      turns.onState({
        state: "idle",
        stopReason: "end_turn",
        background: [{ type: "subagent", sessionId: "child-1" }],
      });
      turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
      const answer = Promise.withResolvers<PromptResponse>();
      const steered = yield* turns
        .steer(() => answer.promise)
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust(quietGraceMs + 200);
      expect(ended).toBe(false);
      turns.onUserMessage("u2");
      answer.resolve({ messageId: "u2" });
      expect(yield* Fiber.join(steered)).toBe("injected");
      turns.onState({ state: "running" });
      expect(ended).toBe(false);
      turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("a repeated idle does not replace the foreground stop reason", async () => {
  const turns = new SessionTurns(() => {});
  const done = Effect.runPromise(turns.runPrompt(async () => ({ messageId: "u1" })));
  turns.onUserMessage("u1");
  await Bun.sleep(0);
  turns.onState({ state: "running" });
  turns.onState({
    state: "idle",
    stopReason: "end_turn",
    background: [{ type: "subagent", sessionId: "child-1" }],
  });
  turns.onState({ state: "idle", stopReason: "max_tokens", background: [] });
  turns.cancel();
  expect(await done).toEqual({ stopReason: "end_turn" });
});

test("a background follow-up ends at its own idle without a second grace period", async () => {
  const turns = new SessionTurns(() => {});
  let ended = false;
  const done = Effect.runPromise(turns.runPrompt(async () => ({ messageId: "u1" })));
  void done.then(() => (ended = true));
  try {
    turns.onUserMessage("u1");
    await Bun.sleep(0);
    turns.onState({ state: "running" });
    turns.onState({
      state: "idle",
      stopReason: "end_turn",
      background: [{ type: "subagent", sessionId: "child-1" }],
    });
    turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
    await Bun.sleep(0);
    expect(ended).toBe(false);
    turns.onState({ state: "running" });
    turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
    await Bun.sleep(0);
    expect(ended).toBe(true);
    expect(await done).toEqual({ stopReason: "end_turn" });
  } finally {
    turns.cancel();
    await done;
  }
});

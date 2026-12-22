import { runtimeLimits } from "../../limits.ts";
import { SessionTurns } from "./turns.ts";
import type {
  BackgroundWork,
  PromptResponse,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { expect, test } from "bun:test";
import { Effect, Fiber, Predicate, Result } from "effect";
import { TestClock } from "effect/testing";
import { rejects } from "node:assert/strict";

const { quietGraceMs, insertionGraceMs } = runtimeLimits.acp;

test("completed receipts retain no idle payloads or billable usage across turns", async () => {
  const turns = new SessionTurns(() => {});
  for (let index = 0; index < 8; index++) {
    const messageId = `receipt-${index}`;
    const answer = Promise.withResolvers<PromptResponse>();
    const done = Effect.runPromise(turns.runPrompt(() => answer.promise, true));
    turns.onState({ state: "running" });
    turns.onState({
      state: "idle",
      stopReason: "max_tokens",
      usage: { totalTokens: 9, inputTokens: 7, outputTokens: 2 },
      _meta: { payload: "x".repeat(100_000) },
    });
    turns.onUserMessage(messageId);
    answer.resolve({ messageId });
    expect(await done).toMatchObject({ stopReason: "max_tokens", usage: { totalTokens: 9 } });
  }
  expect(
    await Effect.runPromise(turns.runPrompt(async () => ({ messageId: "receipt-0" }), true)),
  ).toEqual({ stopReason: "max_tokens", duplicate: true });
  const receipts = [...turns["inserted"].values()];
  expect(receipts).toHaveLength(8);
  expect({
    idlePayloads: receipts.filter((receipt) => Predicate.isObject(receipt.afterIdle)).length,
    usageReceipts: receipts.filter(
      (receipt) =>
        receipt.outcome &&
        Result.isSuccess(receipt.outcome) &&
        receipt.outcome.success.usage !== undefined,
    ).length,
  }).toEqual({ idlePayloads: 0, usageReceipts: 0 });
});

test("state snapshots bound entry reads and keep delegated work live", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurns(() => {});
      const done = yield* startPrompt(turns);
      const work: BackgroundWork[] = [
        { type: "subagent", sessionId: "child" },
        { type: "tool_call", toolCallId: "tool" },
        { type: "terminal", terminalId: "terminal" },
        { type: "_future" },
      ];
      let reads = 0;
      const background = Array.from(work);
      work.forEach((item, index) =>
        Object.defineProperty(background, index, {
          get() {
            reads++;
            return item;
          },
        }),
      );
      turns.onState({ state: "running", background });
      // Include both SDK validation passes and the runtime's single snapshot pass.
      expect(reads).toBeLessThanOrEqual(work.length * 3);
      turns.onState({ state: "idle", stopReason: "max_tokens", background: null });
      yield* TestClock.adjust(quietGraceMs + 1);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onSubagent({ sessionId: "child", state: { state: "idle", background: [] } });
      yield* TestClock.adjust(quietGraceMs);
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "max_tokens" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("a duplicate receipt reuses the observed stop reason without requiring a second idle or billing twice", async () => {
  const turns = new SessionTurns(() => {});
  const send = async () => ({ messageId: "same" });
  const first = Effect.runPromise(turns.runPrompt(send, true));
  turns.onUserMessage("same");
  turns.onState({ state: "running" });
  turns.onState({
    state: "idle",
    stopReason: "max_tokens",
    usage: { totalTokens: 9, inputTokens: 7, outputTokens: 2 },
  });
  expect(await first).toMatchObject({ stopReason: "max_tokens", usage: { totalTokens: 9 } });
  expect(await Effect.runPromise(turns.runPrompt(send, true))).toEqual({
    stopReason: "max_tokens",
    duplicate: true,
  });
});

test("a duplicate failed receipt preserves its original error after another turn completes", async () => {
  const turns = new SessionTurns(() => {});
  const send = async () => ({ messageId: "failed" });
  const first = Effect.runPromise(Effect.result(turns.runPrompt(send, true)));
  const cause = { code: -32603, message: "Provider unavailable", data: { retryable: true } };
  turns.onUserMessage("failed");
  turns.onState({ state: "running" });
  turns.onState({ state: "idle", stopReason: "error", error: cause });
  const failure = await first;
  expect(Result.isFailure(failure) && failure.failure).toMatchObject({
    code: "native-request",
    message: "Provider unavailable",
    cause,
  });
  const next = Effect.runPromise(turns.runPrompt(async () => ({ messageId: "next" }), true));
  turns.onUserMessage("next");
  turns.onState({ state: "running" });
  turns.onState({ state: "idle", stopReason: "end_turn" });
  expect(await next).toEqual({ stopReason: "end_turn" });
  const duplicate = await Effect.runPromise(Effect.result(turns.runPrompt(send, true)));
  expect(duplicate).toEqual(failure);
});

test("a retained receipt without evidence of execution cannot turn a resume snapshot into success", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurns(() => {});
      turns.resume();
      turns.onState({ state: "idle", stopReason: "end_turn" });
      const done = yield* turns
        .runPrompt(async () => ({ messageId: "retained" }), true)
        .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
      yield* Effect.yieldNow;
      yield* TestClock.adjust(insertionGraceMs + 1);
      const outcome = yield* Fiber.join(done);
      expect(Result.isFailure(outcome) && outcome.failure.message).toContain("unknown");
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("a confirmed new insertion can wait for a busy agent to start work", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurns(() => {});
      turns.resume();
      const done = yield* turns
        .runPrompt(async () => ({ messageId: "new" }), true)
        .pipe(Effect.forkChild({ startImmediately: true }));
      turns.onUserMessage("new");
      yield* TestClock.adjust(insertionGraceMs * 2);
      expect(done.pollUnsafe()).toBeUndefined();
      turns.onState({ state: "running" });
      turns.onState({ state: "idle", stopReason: "end_turn" });
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("a resumed prompt accepts a late message update after the receipt and terminal idle", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurns(() => {});
      turns.resume();
      const done = yield* turns
        .runPrompt(async () => ({ messageId: "new" }), true)
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust(1);
      turns.onState({ state: "running" });
      turns.onState({ state: "idle", stopReason: "end_turn" });
      turns.onUserMessage("new");
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test.each(["receipt", "message"])(
  "a fast run ending before both acknowledgements keeps its idle when the %s arrives first",
  (first) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const turns = new SessionTurns(() => {});
        turns.resume();
        turns.onState({ state: "idle" });
        const answer = Promise.withResolvers<PromptResponse>();
        const done = yield* turns
          .runPrompt(() => answer.promise, true)
          .pipe(Effect.forkChild({ startImmediately: true }));
        turns.onState({ state: "running" });
        turns.onState({ state: "idle", stopReason: "max_tokens" });
        if (first === "message") turns.onUserMessage("late");
        answer.resolve({ messageId: "late" });
        yield* TestClock.adjust(1);
        if (first === "receipt") turns.onUserMessage("late");
        yield* TestClock.adjust(insertionGraceMs);
        expect(done.pollUnsafe()).toBeDefined();
        expect(yield* Fiber.join(done)).toMatchObject({ stopReason: "max_tokens" });
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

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

const startPrompt = Effect.fnUntraced(function* (turns: SessionTurns, awaitFollowUp = false) {
  const done = yield* turns
    .runPrompt(async () => ({ messageId: "u1" }), false, awaitFollowUp)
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

test("an expected parent follow-up can resume after three seconds and finish on its own idle", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let ended = false;
      const turns = new SessionTurns(() => (ended = true));
      const done = yield* startPrompt(turns, true);
      turns.onState({ state: "running" });
      turns.onState({
        state: "idle",
        stopReason: "end_turn",
        background: [{ type: "subagent", sessionId: "review" }],
      });
      turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
      yield* TestClock.adjust(3_000);
      expect(ended).toBe(false);
      turns.onState({ state: "running", background: [] });
      yield* TestClock.adjust(30_000);
      expect(ended).toBe(false);
      turns.onState({ state: "idle", stopReason: "max_tokens", background: [] });
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "max_tokens" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("a missing parent follow-up returns control to the host within thirty seconds", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let ended = false;
      const turns = new SessionTurns(() => (ended = true));
      const done = yield* startPrompt(turns, true);
      turns.onState({ state: "running" });
      turns.onSubagent({ sessionId: "review", state: { state: "running" } });
      turns.onState({ state: "idle", stopReason: "end_turn" });
      turns.onSubagent({ sessionId: "review", state: { state: "idle", background: [] } });
      yield* TestClock.adjust(29_999);
      expect(ended).toBe(false);
      yield* TestClock.adjust(1);
      expect(ended).toBe(true);
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("cancelling during the extended follow-up wait retires the delegated turn", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurns(() => {});
      const done = yield* startPrompt(turns, true);
      turns.onState({ state: "running" });
      turns.onSubagent({ sessionId: "review", state: { state: "running" } });
      turns.onState({ state: "idle", stopReason: "end_turn" });
      turns.onSubagent({ sessionId: "review", state: { state: "idle", background: [] } });
      yield* TestClock.adjust(3_000);
      turns.beginCancel();
      turns.cancel();
      expect(yield* Effect.flip(Fiber.join(done))).toMatchObject({ code: "request-cancelled" });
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

test("a repeated idle does not replace the foreground stop reason", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const turns = new SessionTurns(() => {});
      const done = yield* startPrompt(turns);
      turns.onState({ state: "running" });
      turns.onState({
        state: "idle",
        stopReason: "end_turn",
        background: [{ type: "subagent", sessionId: "child-1" }],
      });
      turns.onState({ state: "idle", stopReason: "max_tokens", background: [] });
      yield* TestClock.adjust(quietGraceMs);
      expect(yield* Fiber.join(done)).toEqual({ stopReason: "end_turn" });
    }).pipe(Effect.provide(TestClock.layer())),
  ));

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

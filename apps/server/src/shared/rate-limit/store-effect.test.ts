import { createRateLimitStore, RateLimitStoreError } from "./store-effect";
import type { RatePolicy } from "./types";
import { expect, spyOn, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

const policy: RatePolicy = { name: "test", kind: "window", capacity: 1, windowSeconds: 60 };

function client<T>(ready: Promise<void>, send: () => Promise<T>) {
  const commands: { command: string; args: string[] }[] = [];
  return {
    commands,
    closes: 0,
    connect: () => ready,
    send(command: string, args: string[]) {
      this.commands.push({ command, args });
      return send();
    },
    close() {
      this.closes++;
    },
  };
}

test("a stalled connection times out without sending admission after a late connection", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const ready = Promise.withResolvers<void>();
      const first = client(ready.promise, async () => [1, 0]);
      const second = client(Promise.resolve(), async () => [1, 0]);
      const clients = [first, second];
      const store = createRateLimitStore({ prefix: "test", timeoutMs: 1_000 }, () => {
        const next = clients.shift();
        if (!next) throw new Error("Unexpected reconnect");
        return next;
      });
      const fiber = yield* store.consume(policy, ["user"]).pipe(Effect.result, Effect.forkChild);
      yield* TestClock.adjust(999);
      expect(first.closes).toBe(0);
      expect(first.commands).toHaveLength(0);
      yield* TestClock.adjust(1);
      const result = yield* Fiber.join(fiber);
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "RateLimitStoreError" } });
      if (result._tag === "Failure") expect(result.failure).toBeInstanceOf(RateLimitStoreError);
      expect(first.closes).toBe(1);
      expect(yield* store.consume(policy, ["user"])).toEqual({
        allowed: true,
        retryAfterSeconds: 0,
      });
      ready.resolve(undefined);
      yield* TestClock.adjust(30_000);
      expect(first.commands).toHaveLength(0);
      expect(second.commands).toHaveLength(1);
      expect(second.closes).toBe(0);
      store.close();
      expect(second.closes).toBe(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("a stalled command is closed at the deadline and never retried", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const response = Promise.withResolvers<unknown>();
      const redis = client(Promise.resolve(), () => response.promise);
      let connections = 0;
      const store = createRateLimitStore({ prefix: "test", timeoutMs: 1_000 }, () => {
        connections++;
        return redis;
      });
      const fiber = yield* store.consume(policy, ["user"]).pipe(Effect.result, Effect.forkChild);
      yield* TestClock.adjust(999);
      expect(redis.commands).toHaveLength(1);
      expect(redis.closes).toBe(0);
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "RateLimitStoreError" },
      });
      expect(redis.closes).toBe(1);
      response.reject(new Error("NOSCRIPT No matching script."));
      yield* TestClock.adjust(30_000);
      expect(connections).toBe(1);
      expect(redis.commands).toHaveLength(1);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test.each(["connection", "command"] as const)(
  "interrupting admission during %s closes its connection without retrying",
  async (stage) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const ready = Promise.withResolvers<void>();
        const response = Promise.withResolvers<unknown>();
        const redis = client(
          stage === "connection" ? ready.promise : Promise.resolve(),
          () => response.promise,
        );
        const store = createRateLimitStore({ prefix: "test" }, () => redis);
        const fiber = yield* store.consume(policy, ["user"]).pipe(Effect.forkChild);
        yield* TestClock.adjust(0);
        yield* Fiber.interrupt(fiber);
        expect(redis.closes).toBe(1);
        ready.resolve(undefined);
        response.resolve([1, 0]);
        yield* TestClock.adjust(30_000);
        expect(redis.commands).toHaveLength(stage === "connection" ? 0 : 1);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  },
);

test("a late failure on an old connection does not close its replacement", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const response = Promise.withResolvers<unknown>();
      let calls = 0;
      const first = client(Promise.resolve(), () => {
        calls++;
        return calls === 1 ? response.promise : Promise.reject(new Error("Disconnected"));
      });
      const second = client(Promise.resolve(), async () => [0, 1_001]);
      const clients = [first, second];
      const store = createRateLimitStore({ prefix: "test" }, () => {
        const next = clients.shift();
        if (!next) throw new Error("Unexpected reconnect");
        return next;
      });
      const pending = yield* store.consume(policy, ["one"]).pipe(Effect.result, Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* store.consume(policy, ["two"]).pipe(Effect.result)).toMatchObject({
        _tag: "Failure",
      });
      expect(yield* store.consume(policy, ["three"])).toEqual({
        allowed: false,
        retryAfterSeconds: 2,
      });
      yield* TestClock.adjust(1_000);
      expect(yield* Fiber.join(pending)).toMatchObject({ _tag: "Failure" });
      expect(first.closes).toBe(1);
      expect(second.closes).toBe(0);
      expect(yield* store.consume(policy, ["four"])).toEqual({
        allowed: false,
        retryAfterSeconds: 2,
      });
      expect(second.commands).toHaveLength(2);
      store.close();
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test.each([
  { response: ["invalid", 0] },
  { response: [1, NaN] },
  { response: [1, Infinity] },
  { response: [1, 500] },
  { response: [2, 0] },
  { response: [0, -1] },
])(
  "invalid store response %j fails closed and discards the connection",
  async ({ response }) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const redis = client(Promise.resolve(), async () => response);
        const store = createRateLimitStore({ prefix: "test" }, () => redis);
        expect(yield* store.consume(policy, ["user"]).pipe(Effect.result)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "RateLimitStoreError" },
        });
        expect(redis.closes).toBe(1);
        expect(redis.commands).toHaveLength(1);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  },
);

test("store warnings use the Effect clock and are limited to once per 30 seconds", async () => {
  const warning = spyOn(console, "warn").mockImplementation(() => {});
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = createRateLimitStore({ prefix: "test" }, () =>
          client(Promise.resolve(), async () => {
            throw new Error("Unavailable");
          }),
        );
        yield* store.consume(policy, ["user"]).pipe(Effect.result);
        expect(warning.mock.calls).toEqual([["Rate-limit store unavailable", "test"]]);
        yield* TestClock.adjust(29_999);
        yield* store.consume(policy, ["user"]).pipe(Effect.result);
        expect(warning.mock.calls).toHaveLength(1);
        yield* TestClock.adjust(1);
        yield* store.consume(policy, ["user"]).pipe(Effect.result);
        expect(warning.mock.calls).toHaveLength(2);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  } finally {
    warning.mockRestore();
  }
});

test("synchronous connection failures close the client and permit recovery", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const first = client(Promise.resolve(), async () => [1, 0]);
      first.connect = () => {
        throw new Error("Connect failed");
      };
      const second = client(Promise.resolve(), async () => [1, 0]);
      const clients = [first, second];
      const store = createRateLimitStore({ prefix: "test" }, () => {
        const next = clients.shift();
        if (!next) throw new Error("Unexpected reconnect");
        return next;
      });
      expect(yield* store.consume(policy, ["user"]).pipe(Effect.result)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "RateLimitStoreError" },
      });
      expect(first.closes).toBe(1);
      expect(first.commands).toHaveLength(0);
      expect(yield* store.consume(policy, ["user"])).toEqual({
        allowed: true,
        retryAfterSeconds: 0,
      });
      store.close();
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("rate-limit store uses EVALSHA and falls back to EVAL once on NOSCRIPT", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let calls = 0;
      const redis = client(Promise.resolve(), async () => {
        calls++;
        if (calls === 1) throw new Error("NOSCRIPT No matching script.");
        return [1, 0];
      });
      const store = createRateLimitStore({ prefix: "test" }, () => redis);
      expect(yield* store.consume(policy, ["user"])).toEqual({
        allowed: true,
        retryAfterSeconds: 0,
      });
      expect(redis.commands.map((c) => c.command)).toEqual(["EVALSHA", "EVAL"]);
      expect(yield* store.consume(policy, ["user"])).toEqual({
        allowed: true,
        retryAfterSeconds: 0,
      });
      expect(redis.commands.map((c) => c.command)).toEqual(["EVALSHA", "EVAL", "EVALSHA"]);
      store.close();
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

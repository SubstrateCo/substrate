import { realtimeKeys } from "@substrate/contracts/realtime";

import { createOutboxFinisher, createRedisTransport, createRefreshPublisher } from "./publisher";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { rejects } from "node:assert/strict";

function outboxFixture(available: boolean) {
  const sent: string[] = [];
  const recorded: unknown[][] = [];
  const finished: string[] = [];
  let retries = 0;
  const failures: string[] = [];
  const publish = createRefreshPublisher(
    async (message) => {
      if (!available) throw new Error("Valkey unavailable");
      sent.push(message);
    },
    (message) => failures.push(message),
    {
      record: async (hints) => {
        recorded.push(hints);
      },
      finish: async (id) => {
        finished.push(id);
      },
      retry: () => retries++,
    },
  );
  return { sent, recorded, finished, publish, failures, retries: () => retries };
}

const hint = { audience: realtimeKeys.organization("org"), domain: "tasks" as const };
const stored = { id: "row", changes: [{ ...hint, id: "event" }] };

for (const recovered of [true, false]) {
  test(`failed outbox persistence retries only the same fanout once (recovered: ${recovered})`, async () => {
    const attempts: string[] = [];
    const warnings: string[] = [];
    let retries = 0;
    let writes = 0;
    const publish = createRefreshPublisher(
      async (message) => {
        attempts.push(message);
        if (!recovered || attempts.length === 1) throw new Error(message);
      },
      (message) => warnings.push(message),
      {
        record: async () => {
          writes++;
          throw new Error("private database error");
        },
        finish: () => {},
        retry: () => retries++,
      },
    );
    await publish([hint]);
    expect(retries).toBe(0);
    expect(writes).toBe(1);
    expect(attempts).toEqual([expect.any(String), attempts[0]]);
    expect(warnings).toEqual([
      "Realtime publish failed.",
      "Realtime outbox write failed; relay retry is unconfirmed.",
      ...(recovered ? [] : ["Realtime delivery could not be confirmed."]),
    ]);
  });
}

test("a stored batch publishes with its stored event IDs, then leaves the outbox", async () => {
  const fixture = outboxFixture(true);
  await fixture.publish([hint], stored);
  expect(fixture.sent.map((message) => JSON.parse(message))).toEqual([stored.changes]);
  expect(fixture.finished).toEqual(["row"]);
  expect(fixture.retries()).toBe(0);
});

test("a stored batch that fails to publish stays for the relay", async () => {
  const fixture = outboxFixture(false);
  await fixture.publish([hint], stored);
  expect(fixture.finished).toEqual([]);
  expect(fixture.recorded).toEqual([]);
  expect(fixture.retries()).toBe(1);
});

test("concurrently published batches leave the outbox in one delete, and only once published", async () => {
  const deletes: string[][] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const finisher = yield* createOutboxFinisher(async (ids) => {
        deletes.push(ids);
      }, 60_000);
      const publish = createRefreshPublisher(
        async (message) => {
          if (message.includes("unsent")) throw new Error("Valkey unavailable");
        },
        () => {},
        { record: async () => {}, finish: finisher.finish, retry: () => {} },
      );
      const batch = (id: string) => ({ id, changes: [{ ...hint, id: `${id}-event` }] });
      yield* Effect.promise(() =>
        Promise.all(["first", "second", "unsent", "third"].map((id) => publish([hint], batch(id)))),
      );
      // Publishing does not wait for the delete; nothing is deleted before the flush.
      expect(deletes).toEqual([]);
      yield* finisher.flush;
      expect(deletes).toEqual([["first", "second", "third"]]);
      yield* finisher.flush;
      expect(deletes).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});

test("a flush after an empty flush waits for the intervening delete", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await Effect.runPromise(
    Effect.gen(function* () {
      const finisher = yield* createOutboxFinisher(async () => {
        started.resolve();
        await release.promise;
      }, 60_000);
      yield* finisher.flush;
      finisher.finish("queued");
      const second = yield* Effect.forkChild(finisher.flush);
      yield* Effect.promise(() => started.promise);
      const early = second.pollUnsafe();
      release.resolve();
      expect(early).toBeUndefined();
      yield* Fiber.join(second);
    }).pipe(Effect.scoped),
  );
});

test("closing the scope flushes queued outbox deletes", async () => {
  const deletes: string[][] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const finisher = yield* createOutboxFinisher(async (ids) => {
        deletes.push(ids);
      }, 60_000);
      finisher.finish("queued");
    }).pipe(Effect.scoped),
  );
  expect(deletes).toEqual([["queued"]]);
});

test("a failed outbox delete leaves the rows for the relay without failing later deletes", async () => {
  const deletes: string[][] = [];
  let fail = true;
  await Effect.runPromise(
    Effect.gen(function* () {
      const finisher = yield* createOutboxFinisher(async (ids) => {
        if (fail) throw new Error("Database unavailable");
        deletes.push(ids);
      }, 1);
      finisher.finish("lost");
      yield* finisher.flush;
      fail = false;
      finisher.finish("next");
      yield* finisher.flush;
    }).pipe(Effect.scoped),
  );
  expect(deletes).toEqual([["next"]]);
});

test("Redis transport closes a client when connect throws synchronously", async () => {
  let closes = 0;
  const transport = createRedisTransport(() => ({
    connected: false,
    connect: () => {
      throw new Error("connect failed");
    },
    publish: async () => 1,
    close: () => {
      closes++;
    },
  }));
  await rejects(transport.send("a"), /connect failed/);
  expect(closes).toBe(1);
});

test("Redis transport skips a timed-out send even if the connection opens later", async () => {
  const ready = Promise.withResolvers<void>();
  const published: string[] = [];
  let closes = 0;
  const transport = createRedisTransport(
    () => ({
      connected: false,
      connect: () => ready.promise,
      publish: async (_channel: string, message: string) => {
        published.push(message);
        return 1;
      },
      close: () => {
        closes++;
      },
    }),
    30,
  );
  await rejects(transport.send("late"), /Realtime publish deadline exceeded/);
  expect(closes).toBe(1);
  ready.resolve();
  await transport.send("next");
  expect(published).toEqual(["next"]);
  transport.close();
});

test("Redis transport coalesces concurrent connects and recovers after a publish timeout", async () => {
  let connects = 0;
  let closes = 0;
  let published: string[] = [];
  let attempt = 0;
  const transport = createRedisTransport(() => {
    attempt++;
    const currentAttempt = attempt;
    let readyResolve!: () => void;
    const ready = new Promise<void>((resolve) => {
      readyResolve = resolve;
    });
    return {
      connected: false,
      connect: () => {
        connects++;
        setTimeout(() => readyResolve(), 5);
        return ready;
      },
      publish: async (_channel: string, message: string) => {
        if (currentAttempt === 1) return new Promise<number>(() => {});
        published.push(message);
        return 1;
      },
      close: () => {
        closes++;
      },
    };
  }, 30);
  const results = await Promise.allSettled([transport.send("a"), transport.send("b")]);
  expect(results.every((r) => r.status === "rejected")).toBe(true);
  expect(connects).toBe(1);
  expect(closes).toBe(1);
  await transport.send("c");
  expect(connects).toBe(2);
  expect(published).toEqual(["c"]);
  transport.close();
});

test("a batch from outside a transaction reports publish failure and is stored without failing the caller", async () => {
  const fixture = outboxFixture(false);
  await fixture.publish([hint]);
  expect(fixture.recorded).toEqual([[{ ...hint, id: expect.any(String) }]]);
  expect(fixture.retries()).toBe(1);
  expect(fixture.failures).toEqual(["Realtime publish failed."]);
});

test("publishes each committed batch with fresh event IDs and no record content", async () => {
  const messages: string[] = [];
  const publish = createRefreshPublisher(
    async (message) => {
      messages.push(message);
    },
    () => {},
    { record: async () => {}, finish: async () => {}, retry: () => {} },
  );
  const hints = [{ audience: realtimeKeys.organization("org"), domain: "tasks" as const }];
  await publish(hints);
  await publish(hints);
  const batches = messages.map((message) => JSON.parse(message));
  expect(batches[0]).toEqual([{ ...hints[0], id: expect.any(String) }]);
  expect(batches[1][0].id).not.toBe(batches[0][0].id);
});

test("routing lookup failure is isolated from the committed result", async () => {
  let failures = 0;
  const messages: string[] = [];
  const publish = createRefreshPublisher(
    async (message) => {
      messages.push(message);
    },
    () => {
      failures++;
    },
    { record: async () => {}, finish: async () => {}, retry: () => {} },
  );
  await publish(Promise.reject(new Error("lookup unavailable")));
  expect(messages).toEqual([]);
  expect(failures).toBe(1);
});

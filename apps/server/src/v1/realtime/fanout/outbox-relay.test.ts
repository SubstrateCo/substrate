import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectClock } from "../../../shared/test-support";
import { createOutboxRelay } from "./outbox-relay";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const hint = { audience: realtimeKeys.organization("org"), domain: "tasks" as const };
const batch = (id: string) => ({ id, changes: [{ ...hint, id: `event-${id}` }], retryMs: 5_000 });

async function relay(queue: ReturnType<typeof batch>[], failSends = 0) {
  const clock = await effectClock();
  const sent: string[] = [];
  const finished: string[] = [];
  let failures = failSends;
  const worker = await clock.run(
    createOutboxRelay(
      {
        claim: async () => queue.splice(0, 2),
        send: async (message) => {
          if (failures-- > 0) throw new Error("Valkey unavailable");
          sent.push(message);
        },
        finish: async (id) => {
          finished.push(id);
        },
        reportFailure: () => {},
      },
      { claimLimit: 2 },
    ),
  );
  return { worker, sent, finished, clock, [Symbol.asyncDispose]: clock.stop };
}

test("the relay drains a backlog larger than one claim in one run", async () => {
  const queue = [batch("a"), batch("b"), batch("c")];
  await using s = await relay(queue);
  const { worker, sent, finished, clock } = s;
  await clock.run(worker.idle);
  expect(finished).toEqual(["a", "b", "c"]);
  expect(sent.map((message) => JSON.parse(message)[0].id)).toEqual([
    "event-a",
    "event-b",
    "event-c",
  ]);
});

test("a failed publish leaves only the failed batch for its next attempt", async () => {
  const queue = [batch("a"), batch("b")];
  await using s = await relay(queue, 1);
  const { worker, finished, clock } = s;
  await clock.run(worker.idle);
  expect(finished).toEqual(["b"]);
});

test("a slow publish does not hold up the rest of a lease or start another claim early", async () => {
  await using clock = await effectClock();
  const slow = Promise.withResolvers<void>();
  const started: string[] = [];
  const finished: string[] = [];
  let claims = 0;
  const worker = await clock.run(
    createOutboxRelay(
      {
        claim: async () => (++claims === 1 ? [batch("a"), batch("b")] : []),
        send: async (message) => {
          started.push(JSON.parse(message)[0].id);
          if (started.length === 1) await slow.promise;
        },
        finish: (id) => finished.push(id),
        reportFailure: () => {},
      },
      { claimLimit: 2 },
    ),
  );
  try {
    await clock.settle();
    expect(started).toEqual(["event-a", "event-b"]);
    expect(finished).toEqual(["b"]);
    expect(claims).toBe(1);
  } finally {
    slow.resolve();
    await clock.run(worker.idle);
  }
  expect(finished).toEqual(["b", "a"]);
});

test("relay resumes capped work and keeps failed lease deadlines across earlier wakes", async () => {
  let idle = Effect.void;
  await using clock = await effectClock(0, () => idle);
  const claims: number[] = [];
  const finished: string[] = [];
  const relay = await clock.run(
    createOutboxRelay(
      {
        claim: async () => {
          claims.push(clock.now());
          switch (clock.now()) {
            case 0:
              return [batch("a"), batch("b")];
            case 1_000:
              return [batch("c"), { ...batch("d"), retryMs: 20_000 }];
            case 6_000:
              return [batch("c")];
            case 21_000:
              return [batch("d")];
            default:
              return [];
          }
        },
        send: async () => {
          if (clock.now() === 1_000) throw new Error("offline");
        },
        finish: (id) => finished.push(id),
        reportFailure: () => {},
      },
      { claimLimit: 2, maxRounds: 1 },
    ),
  );
  idle = relay.idle;
  await clock.advance(2_000);
  clock.runSync(relay.retry);
  await clock.advance(19_000);
  expect(claims).toEqual([0, 1_000, 6_000, 13_000, 21_000]);
  expect(finished).toEqual(["a", "b", "c", "d"]);
});

test("a later lease cannot delay the backlog after a full claim exhausts its attempts", async () => {
  let idle = Effect.void;
  await using clock = await effectClock(0, () => idle);
  const queue = [
    { ...batch("later"), retryMs: 60_000 },
    { ...batch("spent"), retryMs: null },
    batch("waiting"),
  ];
  const finished: string[] = [];
  const worker = await clock.run(
    createOutboxRelay(
      {
        claim: async () => queue.splice(0, 1),
        send: async () => {
          if (clock.now() === 0) throw new Error("offline");
        },
        finish: (id) => finished.push(id),
        reportFailure: () => {},
      },
      { claimLimit: 1 },
    ),
  );
  idle = worker.idle;
  await clock.run(idle);
  await clock.run(worker.trigger);
  await clock.advance(11_000);
  expect(finished).toEqual(["waiting"]);
  queue.push(batch("later"));
  await clock.advance(49_000);
  expect(finished).toEqual(["waiting", "later"]);
});

test("an idle relay claims at start and then every five minutes, and a publish failure wakes it when the batch is due", async () => {
  let idle = Effect.void;
  await using clock = await effectClock(0, () => idle);
  const queue: ReturnType<typeof batch>[] = [];
  const claims: number[] = [];
  const sent: string[] = [];
  const relay = await clock.run(
    createOutboxRelay(
      {
        claim: async () => {
          claims.push(clock.now());
          return queue.splice(0, 2);
        },
        send: async (message) => {
          sent.push(message);
        },
        finish: async () => {},
        reportFailure: () => {},
      },
      { claimLimit: 2 },
    ),
  );
  idle = relay.idle;
  await clock.advance(15 * 60_000);
  // An idle hour costs 12 claims, not 60.
  expect(claims).toEqual([0, 300_000, 600_000, 900_000]);
  // A publish failed: its stored batch is due 10 seconds after its commit.
  queue.push(batch("a"));
  clock.runSync(relay.retry);
  await clock.advance(10_999);
  expect(sent).toEqual([]);
  await clock.advance(1);
  expect(claims.at(-1)).toBe(911_000);
  expect(sent.map((message) => JSON.parse(message)[0].id)).toEqual(["event-a"]);
});

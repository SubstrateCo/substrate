import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectClock } from "../../../shared/test-support";
import { createOutboxRelay } from "./outbox-relay";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const hint = { audience: realtimeKeys.organization("org"), domain: "tasks" as const };
const batch = (id: string) => ({ id, changes: [{ ...hint, id: `event-${id}` }] });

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

test("a failed publish stops the run and leaves the batch for its next attempt", async () => {
  const queue = [batch("a"), batch("b")];
  await using s = await relay(queue, 1);
  const { worker, finished, clock } = s;
  await clock.run(worker.idle);
  expect(finished).toEqual([]);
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

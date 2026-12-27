import {
  PushPersistenceError,
  type ClaimedPush,
  type PushDelivery,
} from "@substrate/database/trusted";

import { PushTransportError } from "./push-errors";
import { createPushWorker } from "./push-worker";
import { expect, test } from "bun:test";
import { Deferred, Effect, Fiber } from "effect";

const claimed: ClaimedPush = {
  kind: "notification",
  id: "n1",
  attempt: 1,
  organizationId: "org",
  userId: "bob",
};
const subscription = (endpoint: string) => ({ endpoint, p256dh: "key", auth: "auth" });
const delivery = (...endpoints: string[]): PushDelivery => ({
  payload: { title: "New message", body: "Open Substrate to see it.", url: "/", tag: "t" },
  urgency: "normal",
  subscriptions: endpoints.map(subscription),
});

async function run(options: {
  delivery: PushDelivery | null | Error;
  statuses?: Record<string, number | Error>;
}) {
  const finished: boolean[] = [];
  const forgotten: string[] = [];
  const sent: string[] = [];
  let claims = [claimed];
  const worker = createPushWorker({
    claim: () =>
      Effect.sync(() => {
        const batch = claims;
        claims = [];
        return batch;
      }),
    load: () =>
      options.delivery instanceof Error
        ? Effect.fail(new PushPersistenceError({ operation: "load", cause: options.delivery }))
        : Effect.succeed(options.delivery),
    send: ({ endpoint }) =>
      Effect.suspend(() => {
        sent.push(endpoint);
        const status = options.statuses?.[endpoint] ?? 201;
        if (status instanceof TypeError) return Effect.die(status);
        if (status instanceof Error) return Effect.fail(new PushTransportError({ cause: status }));
        return Effect.succeed(status);
      }),
    forget: (endpoint) =>
      Effect.sync(() => {
        forgotten.push(endpoint);
      }),
    finish: (_, retry) =>
      Effect.sync(() => {
        finished.push(retry);
        return undefined;
      }),
    reportFailure: () => {},
  });
  await Effect.runPromise(worker);
  return { finished, forgotten, sent };
}

test("a delivery reaches every subscription and finishes without a retry", async () => {
  expect(await run({ delivery: delivery("a", "b") })).toEqual({
    finished: [false],
    forgotten: [],
    sent: ["a", "b"],
  });
});

test("a gone subscription is forgotten and a rejected one is not retried", async () => {
  const result = await run({
    delivery: delivery("gone", "bad", "ok"),
    statuses: { gone: 410, bad: 400 },
  });
  expect(result.forgotten).toEqual(["gone"]);
  expect(result.finished).toEqual([false]);
});

test("a busy or unreachable push service, or a failed load, retries the delivery", async () => {
  expect((await run({ delivery: delivery("busy"), statuses: { busy: 503 } })).finished).toEqual([
    true,
  ]);
  expect(
    (await run({ delivery: delivery("limited"), statuses: { limited: 429 } })).finished,
  ).toEqual([true]);
  expect(
    (await run({ delivery: delivery("down"), statuses: { down: new Error("offline") } })).finished,
  ).toEqual([true]);
  expect((await run({ delivery: new Error("database") })).finished).toEqual([true]);
});

test("a notification with nothing to send finishes without sending", async () => {
  expect(await run({ delivery: null })).toEqual({ finished: [false], forgotten: [], sent: [] });
});

test("a transport programming defect is not treated as a retryable delivery", async () => {
  const cause = new TypeError("Unexpected push implementation error.");
  const failure = await run({ delivery: delivery("broken"), statuses: { broken: cause } }).catch(
    (error) => error,
  );
  expect(failure).toBe(cause);
});

function fixture(overrides: Partial<Parameters<typeof createPushWorker>[0]> = {}) {
  let claims = 0;
  const finishes: boolean[] = [];
  const warnings: string[] = [];
  const work = createPushWorker({
    claim: () => Effect.sync(() => (++claims === 1 ? [claimed] : [])),
    load: () => Effect.succeed(delivery("a")),
    send: () => Effect.succeed(201),
    forget: () => Effect.void,
    finish: (_, retry) =>
      Effect.sync(() => {
        finishes.push(retry);
        return undefined;
      }),
    reportFailure: (message) => {
      warnings.push(message);
    },
    ...overrides,
  });
  return { work, finishes, warnings };
}

test("a desktop grace deadline wakes delivery without finishing the requeued push", async () => {
  const { work, finishes } = fixture({
    load: () => Effect.succeed({ deferredUntil: 8000 }),
    send: () => Effect.die(new Error("No push during desktop grace")),
  });
  expect(await Effect.runPromise(work)).toEqual({ retryAt: 8000, backlog: false });
  expect(finishes).toEqual([]);
});

test("a failed subscription removal retries and reports no endpoint or credentials", async () => {
  const f = fixture({
    send: () => Effect.succeed(410),
    forget: () =>
      Effect.fail(
        new PushPersistenceError({
          operation: "forget",
          cause: new Error("https://push.example.com/secret auth=secret"),
        }),
      ),
  });
  await Effect.runPromise(f.work);
  expect(f.finishes).toEqual([true]);
  expect(f.warnings).toEqual(["A Web Push delivery failed; it will be retried."]);
});

test("a defect aborts the flush without finishing the claim or sending the next delivery", async () => {
  const cause = new TypeError("token=secret");
  let sends = 0;
  const f = fixture({
    claim: () => Effect.succeed([claimed, { ...claimed, id: "n2" }]),
    send: () =>
      Effect.suspend(() => {
        sends++;
        return Effect.die(cause);
      }),
  });
  const failure = await Effect.runPromise(Effect.result(f.work)).catch((error) => error);
  expect(failure).toBe(cause);
  expect(f.finishes).toEqual([]);
  expect(f.warnings).toEqual([]);
  expect(sends).toBe(1);
});

test("a failed finish leaves later claims alone for crash recovery", async () => {
  const failure = new PushPersistenceError({ operation: "finish", cause: new Error("database") });
  let sends = 0;
  const f = fixture({
    claim: () => Effect.succeed([claimed, { ...claimed, id: "n2" }]),
    send: () =>
      Effect.sync(() => {
        sends++;
        return 201;
      }),
    finish: () => Effect.fail(failure),
  });
  expect(await Effect.runPromise(f.work)).toEqual({ backlog: false, retryAt: undefined });
  expect(sends).toBe(1);
  expect(f.warnings).toEqual(["Web Push is unavailable; pending alerts will be retried."]);
});

test("a later claim failure does not lose retries from saved deliveries", async () => {
  let claims = 0;
  const f = fixture({
    claim: () =>
      Effect.suspend(() =>
        ++claims === 1
          ? Effect.succeed([claimed])
          : Effect.fail(
              new PushPersistenceError({ operation: "claim", cause: new Error("database") }),
            ),
      ),
    finish: () => Effect.succeed(60_000),
  });
  expect(await Effect.runPromise(f.work)).toEqual({ retryAt: 60_000, backlog: false });
  expect(f.warnings).toEqual(["Web Push is unavailable; pending alerts will be retried."]);
});

test("a later finish failure retains saved retries and leaves remaining claims alone", async () => {
  let sends = 0;
  let finishes = 0;
  const f = fixture({
    claim: () => Effect.succeed([claimed, { ...claimed, id: "n2" }, { ...claimed, id: "n3" }]),
    send: () =>
      Effect.sync(() => {
        sends++;
        return 201;
      }),
    finish: () =>
      Effect.suspend(() =>
        ++finishes === 1
          ? Effect.succeed(60_000)
          : Effect.fail(
              new PushPersistenceError({ operation: "finish", cause: new Error("database") }),
            ),
      ),
  });
  expect(await Effect.runPromise(f.work)).toEqual({ retryAt: 60_000, backlog: false });
  expect(sends).toBe(2);
  expect(f.warnings).toEqual(["Web Push is unavailable; pending alerts will be retried."]);
});

test("the flush stops at ten batches and retains the earliest retry", async () => {
  let claims = 0;
  let finishes = 0;
  const f = fixture({
    claim: () =>
      Effect.sync(() => {
        claims++;
        return [claimed];
      }),
    finish: () =>
      Effect.sync(() => {
        finishes++;
        return finishes === 2 ? 60_000 : 120_000;
      }),
  });
  expect(await Effect.runPromise(f.work)).toEqual({ retryAt: 60_000, backlog: true });
  expect(claims).toBe(10);
  expect(finishes).toBe(10);
});

test("subscriptions send concurrently and finish only after every outcome settles", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const bothStarted = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const sent: string[] = [];
      const f = fixture({
        load: () => Effect.succeed(delivery("a", "b")),
        send: ({ endpoint }) =>
          Effect.gen(function* () {
            sent.push(endpoint);
            if (sent.length === 2) yield* Deferred.succeed(bothStarted, undefined);
            yield* Deferred.await(release);
            return endpoint === "a" ? 503 : 201;
          }),
      });
      const pending = yield* Effect.forkChild(f.work);
      yield* Deferred.await(bothStarted);
      expect(sent.toSorted()).toEqual(["a", "b"]);
      expect(f.finishes).toEqual([]);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(pending);
      expect(f.finishes).toEqual([true]);
    }),
  );
});

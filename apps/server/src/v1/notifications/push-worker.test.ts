import type { ClaimedPush, PushDelivery } from "@substrate/database/trusted";

import { PushWorker } from "./push-worker";
import { expect, test } from "bun:test";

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
  const worker = new PushWorker({
    claim: async () => {
      const batch = claims;
      claims = [];
      return batch;
    },
    load: async () => {
      if (options.delivery instanceof Error) throw options.delivery;
      return options.delivery;
    },
    send: async ({ endpoint }) => {
      sent.push(endpoint);
      const status = options.statuses?.[endpoint] ?? 201;
      if (status instanceof Error) throw status;
      return status;
    },
    forget: async (endpoint) => {
      forgotten.push(endpoint);
    },
    finish: async (_, retry) => {
      finished.push(retry);
    },
    reportFailure: () => {},
  });
  worker.trigger();
  await worker.idle();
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

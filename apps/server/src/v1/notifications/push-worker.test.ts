import type { ClaimedPush, PushDelivery, PushTarget } from "@substrate/database/trusted";

import { PushWorker, type Outcome } from "./push-worker";
import { expect, test } from "bun:test";

const claimOf = (id: string): ClaimedPush => ({
  kind: "notification",
  id,
  attempt: 1,
  organizationId: "org",
  userId: "bob",
});
const claimed = claimOf("n1");
const web = (endpoint: string): PushTarget => ({ kind: "web", endpoint, p256dh: "key", auth: "a" });
const native = (token: string): PushTarget => ({
  kind: "native",
  provider: "expo",
  token,
  platform: "ios",
});
const addressOf = (target: PushTarget) => (target.kind === "web" ? target.endpoint : target.token);
const delivery = (...targets: PushTarget[]): PushDelivery => ({
  payload: { title: "New message", body: "Open Substrate to see it.", url: "/", tag: "t" },
  urgency: "normal",
  targets,
  badge: null,
});
const browsers = (...endpoints: string[]) => delivery(...endpoints.map(web));

async function run(options: {
  delivery: PushDelivery | null | Error;
  /** The delivery of each claim by id, when claims differ. */
  byClaim?: Map<string, PushDelivery>;
  statuses?: Partial<Record<string, number | Error>>;
  native?: Map<string, Outcome> | Error;
  claims?: ClaimedPush[][];
}) {
  const finished: boolean[] = [];
  const forgotten: string[] = [];
  const sent: string[] = [];
  const nativeRequests: string[][] = [];
  const claims = options.claims ?? [[claimed]];
  const worker = new PushWorker({
    claim: async () => claims.shift() ?? [],
    load: async (push) => {
      if (options.delivery instanceof Error) throw options.delivery;
      return options.byClaim?.get(push.id) ?? options.delivery;
    },
    sendWeb: async ({ endpoint }) => {
      sent.push(endpoint);
      const status = options.statuses?.[endpoint] ?? 201;
      if (status instanceof Error) throw status;
      return status;
    },
    sendNative: async (pushes) => {
      if (options.native instanceof Error) throw options.native;
      nativeRequests.push(pushes.map(({ target }) => target.token));
      return pushes.map(({ target }) =>
        options.native instanceof Error ? "retry" : (options.native?.get(target.token) ?? "sent"),
      );
    },
    forget: async (target) => {
      forgotten.push(addressOf(target));
    },
    finish: async (_, retry) => {
      finished.push(retry);
    },
    reportFailure: () => {},
  });
  const flush = async () => {
    worker.trigger();
    await worker.idle();
  };
  await flush();
  return { finished, forgotten, sent, nativeRequests, flush, claims };
}

test("a delivery reaches every subscription and finishes without a retry", async () => {
  expect(await run({ delivery: browsers("a", "b") })).toMatchObject({
    finished: [false],
    forgotten: [],
    sent: ["a", "b"],
  });
});

test("a gone subscription is forgotten and a rejected one is not retried", async () => {
  const result = await run({
    delivery: browsers("gone", "bad", "ok"),
    statuses: { gone: 410, bad: 400 },
  });
  expect(result.forgotten).toEqual(["gone"]);
  expect(result.finished).toEqual([false]);
});

test("a busy or unreachable push service, or a failed load, retries the delivery", async () => {
  expect((await run({ delivery: browsers("busy"), statuses: { busy: 503 } })).finished).toEqual([
    true,
  ]);
  expect(
    (await run({ delivery: browsers("limited"), statuses: { limited: 429 } })).finished,
  ).toEqual([true]);
  expect(
    (await run({ delivery: browsers("down"), statuses: { down: new Error("offline") } })).finished,
  ).toEqual([true]);
  expect((await run({ delivery: new Error("database") })).finished).toEqual([true]);
});

test("a notification with nothing to send finishes without sending", async () => {
  expect(await run({ delivery: null })).toMatchObject({
    finished: [false],
    forgotten: [],
    sent: [],
  });
});

test("the native pushes of a claimed batch go out in one send, and an unregistered device is forgotten", async () => {
  const result = await run({
    claims: [[claimOf("n1"), claimOf("n2")]],
    delivery: null,
    byClaim: new Map([
      ["n1", delivery(web("browser"), native("phone"))],
      ["n2", delivery(native("dead"))],
    ]),
    native: new Map([["dead", "gone"]]),
  });
  expect(result.nativeRequests).toEqual([["phone", "dead"]]);
  expect(result.sent).toEqual(["browser"]);
  expect(result.forgotten).toEqual(["dead"]);
  expect(result.finished).toEqual([false, false]);
});

test("a native send that fails retries the delivery", async () => {
  expect(
    (await run({ delivery: delivery(native("phone")), native: new Error("offline") })).finished,
  ).toEqual([true]);
  expect(
    (await run({ delivery: delivery(native("phone")), native: new Map([["phone", "retry"]]) }))
      .finished,
  ).toEqual([true]);
});

test("a retry sends only to the targets whose last attempt may still succeed", async () => {
  const statuses = { busy: 503 };
  const nativeOutcomes = new Map<string, Outcome>([["limited", "retry"]]);
  const result = await run({
    claims: [[claimed]],
    delivery: delivery(web("ok"), web("busy"), native("phone"), native("limited")),
    statuses,
    native: nativeOutcomes,
  });
  expect(result.finished).toEqual([true]);
  statuses.busy = 201;
  nativeOutcomes.set("limited", "sent");
  result.claims.push([{ ...claimed, attempt: 2 }]);
  result.sent.length = 0;
  await result.flush();
  expect(result.sent).toEqual(["busy"]);
  expect(result.nativeRequests).toEqual([["phone", "limited"], ["limited"]]);
  expect(result.finished).toEqual([true, false]);
});

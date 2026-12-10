import type { PushDelivery } from "@substrate/database/trusted";

import { createPushSender } from "./push-client";
import { PushTransportError } from "./push-errors";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { WebPushError } from "web-push";

const config = { publicKey: "public", privateKey: "private", subject: "mailto:ops@example.com" };
const subscription = { endpoint: "https://push.example.com/secret", p256dh: "key", auth: "auth" };
const delivery: PushDelivery = {
  payload: { title: "New message", body: "Open Substrate.", url: "/", tag: "conversation:one" },
  urgency: "normal",
  subscriptions: [subscription],
};

test("the sender preserves payload, delivery policy and a stable provider-safe topic", async () => {
  const topics: (string | undefined)[] = [];
  let requests = 0;
  const send = createPushSender(config, async (target, body, options) => {
    requests++;
    expect(target).toEqual({
      endpoint: subscription.endpoint,
      keys: { p256dh: "key", auth: "auth" },
    });
    expect(body).toBe(JSON.stringify(delivery.payload));
    expect(options).toMatchObject({
      vapidDetails: config,
      TTL: 3_600,
      urgency: "normal",
      timeout: 10_000,
    });
    topics.push(options?.topic);
    return { statusCode: 201, body: "", headers: {} };
  });
  const call = send(subscription, delivery);
  expect(requests).toBe(0);
  expect(await Effect.runPromise(call)).toBe(201);
  await Effect.runPromise(call);
  expect(topics[0]).toMatch(/^[a-zA-Z0-9_-]{32}$/);
  expect(topics[1]).toBe(topics[0]);
});

test.each([404, 410, 429, 503])(
  "provider rejection %i stays available to delivery policy",
  async (status) => {
    const send = createPushSender(config, async () => {
      throw new WebPushError("secret", status, {}, "secret", subscription.endpoint);
    });
    expect(await Effect.runPromise(send(subscription, delivery))).toBe(status);
  },
);

test("a network rejection is a typed transport failure", async () => {
  const cause = new Error("offline: token=secret");
  const send = createPushSender(config, async () => {
    throw cause;
  });
  const error = await Effect.runPromise(Effect.flip(send(subscription, delivery)));
  expect(error).toBeInstanceOf(PushTransportError);
  expect(error.cause).toBe(cause);
});

test.each([TypeError, ReferenceError])("a %s remains a defect", async (ErrorConstructor) => {
  const cause = new ErrorConstructor("implementation error: secret");
  const send = createPushSender(config, async () => {
    throw cause;
  });
  const failure = await Effect.runPromise(Effect.result(send(subscription, delivery))).catch(
    (error) => error,
  );
  expect(failure).toBe(cause);
});

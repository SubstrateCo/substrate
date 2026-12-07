import type { NativePushTarget, PushDelivery } from "@substrate/database/trusted";

import {
  createExpoPush,
  expoMessage,
  receiptDelayMs,
  topicOf,
  type ExpoMessage,
} from "./expo-push";
import { expect, test } from "bun:test";

const target = (token: string, platform: "ios" | "android" = "ios"): NativePushTarget => ({
  kind: "native",
  provider: "expo",
  token,
  platform,
});
const delivery: PushDelivery = {
  payload: {
    title: "Alice mentioned you",
    body: "Ready to ship",
    url: "https://app.example.com/messages?workspaceId=w&conversationId=c",
    tag: "conversation:c",
  },
  urgency: "high",
  targets: [],
  badge: 3,
};

test("an iOS message replaces and groups by tag and carries the badge", () => {
  expect(expoMessage(target("ExponentPushToken[a]"), delivery)).toEqual({
    to: "ExponentPushToken[a]",
    title: "Alice mentioned you",
    body: "Ready to ship",
    data: { url: delivery.payload.url, tag: "conversation:c", badge: 3 },
    sound: "default",
    priority: "high",
    ttl: 3600,
    threadId: "conversation:c",
    badge: 3,
    collapseId: topicOf("conversation:c"),
  });
});

test("an Android message replaces by tag on the alerts channel and sends the badge as data", () => {
  const message = expoMessage(target("ExponentPushToken[a]", "android"), {
    ...delivery,
    urgency: "normal",
  });
  expect(message).toMatchObject({
    priority: "normal",
    tag: "conversation:c",
    channelId: "alerts",
    data: { badge: 3 },
  });
  expect(message.badge).toBeUndefined();
  expect(message.collapseId).toBeUndefined();
});

function fakeExpo(options: {
  send?: (messages: ExpoMessage[]) => Response | Error;
  receipts?: (ids: string[]) => Response | Error;
  accessToken?: string;
}) {
  let clock = 0;
  const requests: { path: string; body: unknown; messages: number; authorization?: string }[] = [];
  const forgotten: string[] = [];
  const expo = createExpoPush({
    config: { apiURL: "https://expo.test/push", accessToken: options.accessToken },
    forget: async (token) => {
      forgotten.push(token);
    },
    now: () => clock,
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      const body = JSON.parse(init.body);
      requests.push({
        path,
        body,
        messages: Array.isArray(body) ? body.length : 0,
        authorization: init.headers.authorization,
      });
      const response =
        path === "/push/send"
          ? (options.send?.(body) ?? okTickets(body))
          : (options.receipts?.(body.ids) ?? Response.json({ data: {} }));
      if (response instanceof Error) throw response;
      return response;
    },
  });
  return {
    expo,
    requests,
    forgotten,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}
const okTickets = (messages: ExpoMessage[]) =>
  Response.json({
    data: messages.map((message) => ({ status: "ok", id: `ticket-${message.to}` })),
  });
const messages = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    expoMessage(target(`ExponentPushToken[${index}]`), delivery),
  );

test("messages go out in requests of at most 100, with one outcome per message in order", async () => {
  const fake = fakeExpo({ accessToken: "secret" });
  const outcomes = await fake.expo.send(messages(205));
  expect(fake.requests.map(({ messages }) => messages)).toEqual([100, 100, 5]);
  expect(fake.requests[0]!.authorization).toBe("Bearer secret");
  expect(outcomes).toHaveLength(205);
  expect(new Set(outcomes)).toEqual(new Set(["sent"]));
});

test("tickets map to outcomes: unregistered devices are gone, rate limits retry, others reject", async () => {
  const fake = fakeExpo({
    send: () =>
      Response.json({
        data: [
          { status: "ok", id: "a" },
          { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
          { status: "error", message: "slow down", details: { error: "MessageRateExceeded" } },
          { status: "error", message: "too big", details: { error: "MessageTooBig" } },
        ],
      }),
  });
  expect(await fake.expo.send(messages(4))).toEqual(["sent", "gone", "retry", "rejected"]);
});

test("a busy, unreachable or unreadable service retries every message; a refused request rejects them", async () => {
  const outcomes = async (send: () => Response | Error) =>
    new Set(await fakeExpo({ send }).expo.send(messages(2)));
  expect(await outcomes(() => new Response(null, { status: 429 }))).toEqual(new Set(["retry"]));
  expect(await outcomes(() => new Response(null, { status: 502 }))).toEqual(new Set(["retry"]));
  expect(await outcomes(() => new Error("offline"))).toEqual(new Set(["retry"]));
  expect(await outcomes(() => Response.json({ data: [{ status: "ok", id: "a" }] }))).toEqual(
    new Set(["retry"]),
  );
  expect(
    await outcomes(() =>
      Response.json({ errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS" }] }, { status: 400 }),
    ),
  ).toEqual(new Set(["rejected"]));
});

test("receipts are read 15 minutes after the send and forget unregistered devices", async () => {
  const fake = fakeExpo({
    receipts: () =>
      Response.json({
        data: {
          "ticket-ExponentPushToken[0]": { status: "ok" },
          "ticket-ExponentPushToken[1]": {
            status: "error",
            details: { error: "DeviceNotRegistered" },
          },
        },
      }),
  });
  await fake.expo.send(messages(3));
  expect(await fake.expo.checkReceipts()).toBe(receiptDelayMs);
  expect(fake.requests.filter(({ path }) => path === "/push/getReceipts")).toEqual([]);

  fake.advance(receiptDelayMs);
  expect(await fake.expo.checkReceipts()).toBeUndefined();
  const reads = fake.requests.filter(({ path }) => path === "/push/getReceipts");
  expect(reads.map(({ body }) => body)).toEqual([
    {
      ids: [
        "ticket-ExponentPushToken[0]",
        "ticket-ExponentPushToken[1]",
        "ticket-ExponentPushToken[2]",
      ],
    },
  ]);
  expect(fake.forgotten).toEqual(["ExponentPushToken[1]"]);
  // Every ticket left the list, including the one Expo had no receipt for.
  await fake.expo.checkReceipts();
  expect(fake.requests.filter(({ path }) => path === "/push/getReceipts")).toHaveLength(1);
});

test("a failed receipt read keeps the tickets and waits five minutes before the next one", async () => {
  let available = false;
  const fake = fakeExpo({
    receipts: () =>
      available
        ? Response.json({
            data: {
              "ticket-ExponentPushToken[0]": {
                status: "error",
                details: { error: "DeviceNotRegistered" },
              },
            },
          })
        : new Response(null, { status: 503 }),
  });
  await fake.expo.send(messages(1));
  fake.advance(receiptDelayMs);
  expect(await fake.expo.checkReceipts()).toBe(receiptDelayMs + 5 * 60_000);
  available = true;
  await fake.expo.checkReceipts();
  expect(fake.forgotten).toEqual([]);
  fake.advance(5 * 60_000);
  await fake.expo.checkReceipts();
  expect(fake.forgotten).toEqual(["ExponentPushToken[0]"]);
});

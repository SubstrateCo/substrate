import { externalMcpUrl, wakeEvent } from "@substrate/contracts/external-assistants";
import type { WakeToSend } from "@substrate/database/external-assistants";

import { wakeBodyLimit, wakeOutcomeOf, wakeRequest, wakeTestRequest } from "./request";
import { eventSubscriptionId, signingKey } from "./standard-webhooks";
import { expect, setSystemTime, test } from "bun:test";
import { createHmac, randomBytes } from "node:crypto";
import { z } from "zod";

const apiURL = "https://api.example.com";
const assistantId = "0195f0a4-6b8e-7c3d-9a1b-2c3d4e5f6a7b";
const id = () => crypto.randomUUID();
const wake = (): WakeToSend => ({
  kind: "webhook",
  url: "https://hooks.example.com/routine",
  secretCiphertext: "$ba$1$sealed",
  assistantId,
  item: {
    id: id(),
    reason: "subscription",
    sourceRef: {
      subscriptionId: id(),
      conversationId: id(),
      messageIds: Array.from({ length: 50 }, id),
      activityIds: Array.from({ length: 50 }, id),
    },
    createdAt: new Date("2026-12-01T10:00:00Z"),
  },
});

test("a webhook wake carries the key as a bearer token and only IDs in a small body", () => {
  const delivery = { id: id(), attempt: 2 };
  const source = wake();
  const request = wakeRequest(source, "grok-key", apiURL, delivery);
  expect(request.url).toBe("https://hooks.example.com/routine");
  expect(request.headers).toEqual({
    authorization: "Bearer grok-key",
    "content-type": "application/json",
    "substrate-event": "assistant.wake",
    "substrate-delivery": delivery.id,
    "substrate-attempt": "2",
  });
  // A full subscription item's ID lists stay out: the assistant reads them with its tools.
  expect(wakeEvent.parse(JSON.parse(request.body))).toEqual({
    assistantId,
    mcpUrl: externalMcpUrl(apiURL, assistantId),
    itemId: source.item.id,
    reason: "subscription",
    conversationId: source.item.sourceRef.conversationId,
  });
  expect(Buffer.byteLength(request.body)).toBeLessThan(wakeBodyLimit);
  expect(request.body).not.toContain("grok-key");
});

/** A Standard Webhooks secret, as an MCP client sends it. */
const secret = `whsec_${randomBytes(32).toString("base64")}`;

/** Checks a Standard Webhooks signature as a receiver does, from the secret alone. */
function verifies(headers: Record<string, string>, body: string) {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const signed = `${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${body}`;
  const expected = `v1,${createHmac("sha256", key).update(signed).digest("base64")}`;
  return headers["webhook-signature"] === expected;
}

test("an MCP event wake is the event envelope, signed with the subscription secret", () => {
  const delivery = { id: id(), attempt: 1 };
  const source = { ...wake(), kind: "mcp_event" as const, url: "https://chatgpt.example/hook/1" };
  const request = wakeRequest(source, secret, apiURL, delivery);
  const body = z
    .strictObject({
      eventId: z.string(),
      name: z.literal("assistant.wake"),
      timestamp: z.string(),
      data: wakeEvent,
      cursor: z.null(),
    })
    .parse(JSON.parse(request.body));
  // One server ID is both the event's ID and the message's: header-safe, from the delivery row.
  expect(body.eventId).toBe(request.headers["webhook-id"]!);
  expect(body.eventId).toMatch(/^evt_[0-9a-f]{32}$/);
  expect(body.timestamp).toBe("2026-12-01T10:00:00.000Z");
  expect(body.data.itemId).toBe(source.item.id);
  expect(request.headers["x-mcp-subscription-id"]).toBe(
    eventSubscriptionId(assistantId, "https://chatgpt.example/hook/1"),
  );
  expect(verifies(request.headers, request.body)).toBe(true);
  expect(request.headers.authorization).toBeUndefined();
  expect(request.body).not.toContain(secret);
  expect(Buffer.byteLength(request.body)).toBeLessThan(wakeBodyLimit);
});

test("a retry keeps the event ID and is signed again at its own time", () => {
  const delivery = { id: id(), attempt: 1 };
  const source = { ...wake(), kind: "mcp_event" as const };
  const first = wakeRequest(source, secret, apiURL, delivery);
  setSystemTime(new Date(Date.now() + 60_000));
  try {
    const retry = wakeRequest(source, secret, apiURL, { ...delivery, attempt: 2 });
    expect(retry.headers["webhook-id"]).toBe(first.headers["webhook-id"]!);
    expect(retry.body).toBe(first.body);
    expect(Number(retry.headers["webhook-timestamp"])).toBeGreaterThanOrEqual(
      Number(first.headers["webhook-timestamp"]) + 60,
    );
    expect(retry.headers["webhook-signature"]).not.toBe(first.headers["webhook-signature"]!);
    expect(verifies(retry.headers, retry.body)).toBe(true);
  } finally {
    setSystemTime();
  }
});

test("a subscription ID depends on the assistant and the callback URL only", () => {
  const url = "https://chatgpt.example/hook/1";
  const subscription = eventSubscriptionId(assistantId, url);
  expect(eventSubscriptionId(assistantId, url)).toBe(subscription);
  expect(eventSubscriptionId(id(), url)).not.toBe(subscription);
  expect(eventSubscriptionId(assistantId, `${url}x`)).not.toBe(subscription);
  expect(subscription).toMatch(/^sub_[0-9a-f]{32}$/);
});

test.each([
  ["a 24-byte key", `whsec_${randomBytes(24).toString("base64")}`, true],
  ["a 64-byte key", `whsec_${randomBytes(64).toString("base64")}`, true],
  ["a 23-byte key", `whsec_${randomBytes(23).toString("base64")}`, false],
  ["a 65-byte key", `whsec_${randomBytes(65).toString("base64")}`, false],
  ["no prefix", randomBytes(32).toString("base64"), false],
  ["base64url, not base64", `whsec_${"_-".repeat(22)}`, false],
  ["text that is not base64", "whsec_not base64!", false],
] as const)("a secret with %s is accepted: %p", (_name, value, accepted) => {
  expect(signingKey(value) !== null).toBe(accepted);
});

test("a test wake names no item", () => {
  const request = wakeTestRequest(
    { id: id(), url: "https://hooks.example.com/routine", assistantId },
    "grok-key",
    apiURL,
  );
  expect(request.headers["substrate-event"]).toBe("assistant.wake.test");
  expect(JSON.parse(request.body)).toEqual({
    assistantId,
    mcpUrl: externalMcpUrl(apiURL, assistantId),
    test: true,
  });
});

test.each([
  [200, "sent"],
  [204, "sent"],
  [410, "gone"],
  [401, "refused"],
  [403, "refused"],
  [404, "refused"],
  [429, "retry"],
  [500, "retry"],
  [503, "retry"],
  [301, "rejected"],
  [400, "rejected"],
  // Too large for the receiver: this wake only is dropped, never retried.
  [413, "rejected"],
  [422, "rejected"],
] as const)("HTTP %i is %s", (status, outcome) => {
  expect(wakeOutcomeOf(status)).toBe(outcome);
});
